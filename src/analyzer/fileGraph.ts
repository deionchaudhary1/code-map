import fs from "node:fs";
import path from "node:path";
import { Project, SyntaxKind, type SourceFile } from "ts-morph";
import type { FileGraph, FileNode, ImportEdge, RouteDefinition } from "../types.js";
import { walkSourceFiles, type WalkOptions } from "./walk.js";
import { createModuleResolver } from "./moduleResolver.js";
import { tarjanSCC } from "./scc.js";
import { collectRoutes } from "./routes.js";
import { collectApiCalls, resolveApiCalls } from "./apiCalls.js";
import { sourceText, type SourceTextOptions } from "./sourceTexts.js";

function toFileId(rootDir: string, absolutePath: string): string {
  return path.relative(rootDir, absolutePath).split(path.sep).join("/");
}

function toFolder(fileId: string): string {
  const slashIndex = fileId.indexOf("/");
  return slashIndex === -1 ? "." : fileId.slice(0, slashIndex);
}

function getExportedNames(sourceFile: SourceFile): string[] {
  const names = new Set<string>();
  for (const [name] of sourceFile.getExportedDeclarations()) {
    names.add(name);
  }
  return Array.from(names);
}

interface RawEdge {
  sourceFileAbs: string;
  targetFileAbs: string;
  importedSymbols: string[];
  isTypeOnly: boolean;
  line: number;
}

function collectEdgesForFile(
  sourceFile: SourceFile,
  fileAbsPath: string,
  walkedSet: Set<string>,
  resolveModule: ReturnType<typeof createModuleResolver>,
): RawEdge[] {
  const edges: RawEdge[] = [];

  function resolveTarget(specifier: string): string | undefined {
    const target = resolveModule(specifier, fileAbsPath);
    return target && walkedSet.has(target) ? target : undefined;
  }

  // import declarations
  for (const importDecl of sourceFile.getImportDeclarations()) {
    const specifier = importDecl.getModuleSpecifierValue();
    const target = resolveTarget(specifier);
    if (!target) continue;

    const importedSymbols: string[] = [];
    const defaultImport = importDecl.getDefaultImport();
    if (defaultImport) importedSymbols.push("default");
    const namespaceImport = importDecl.getNamespaceImport();
    if (namespaceImport) importedSymbols.push("*");
    for (const named of importDecl.getNamedImports()) {
      importedSymbols.push(named.getName());
    }

    edges.push({
      sourceFileAbs: fileAbsPath,
      targetFileAbs: target,
      line: importDecl.getStartLineNumber(),
      importedSymbols,
      isTypeOnly: importDecl.isTypeOnly() || (
        !defaultImport && !namespaceImport && importDecl.getNamedImports().length > 0 &&
        importDecl.getNamedImports().every((named) => named.isTypeOnly())
      ),
    });
  }

  // re-exports: export { x } from './y'; export * from './y'
  for (const exportDecl of sourceFile.getExportDeclarations()) {
    const specifier = exportDecl.getModuleSpecifierValue();
    if (!specifier) continue; // local re-export, e.g. `export { x }`
    const target = resolveTarget(specifier);
    if (!target) continue;

    const importedSymbols: string[] = [];
    const namedExports = exportDecl.getNamedExports();
    if (namedExports.length === 0) {
      importedSymbols.push("*");
    } else {
      for (const named of namedExports) importedSymbols.push(named.getName());
    }

    edges.push({
      sourceFileAbs: fileAbsPath,
      targetFileAbs: target,
      line: exportDecl.getStartLineNumber(),
      importedSymbols,
      isTypeOnly: exportDecl.isTypeOnly() || (
        namedExports.length > 0 && namedExports.every((named) => named.isTypeOnly())
      ),
    });
  }

  // require('./x') calls
  for (const callExpr of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = callExpr.getExpression();
    if (expr.getKind() !== SyntaxKind.Identifier || expr.getText() !== "require") continue;
    const [arg] = callExpr.getArguments();
    if (!arg || arg.getKind() !== SyntaxKind.StringLiteral) continue;
    const specifier = arg.getText().slice(1, -1);
    const target = resolveTarget(specifier);
    if (!target) continue;

    edges.push({
      sourceFileAbs: fileAbsPath,
      targetFileAbs: target,
      line: callExpr.getStartLineNumber(),
      importedSymbols: ["*"],
      isTypeOnly: false,
    });
  }

  return edges;
}

type AnalysisOptions = WalkOptions & SourceTextOptions;
interface AnalysisCache {
  project?: Project;
  filePaths?: string[];
  externalReads?: Map<string, string | undefined>;
  retain?: boolean;
}

function readOptional(file: string): string | undefined {
  try { return fs.readFileSync(file, "utf8"); } catch { return undefined; }
}

function externalReads(project: Project, filePaths: string[]): Map<string, string | undefined> {
  const managed = new Set(filePaths.map((file) => { try { return fs.realpathSync(file); } catch { return file; } }));
  const reads = new Map<string, string | undefined>();
  for (const sf of project.getProgram().compilerObject.getSourceFiles()) {
    let file: string;
    try { file = fs.realpathSync(sf.fileName); } catch { continue; } // Compiler-bundled virtual libraries do not have disk paths.
    if (managed.has(file)) continue;
    // Compare the next disk read with the text actually parsed by the compiler,
    // rather than a later disk read that may already contain a newer edit.
    reads.set(file, sf.text);
    // A package entry-point change can redirect an unchanged import to a
    // different declaration. Track manifests on that declaration's ancestry.
    for (let directory = path.dirname(file); ; directory = path.dirname(directory)) {
      const manifest = path.join(directory, "package.json");
      if (!reads.has(manifest)) reads.set(manifest, readOptional(manifest));
      if (path.basename(directory) === "node_modules" || path.dirname(directory) === directory) break;
    }
  }
  return reads;
}

/** Retains parsed sources for one workspace; graph relationships are rebuilt each pass. */
export function createFileGraphAnalyzer(rootDir: string) {
  let cache: AnalysisCache = { retain: true };
  return {
    analyze(options: AnalysisOptions = {}): FileGraph { return analyze(rootDir, options, cache); },
    reset(): void { cache = { retain: true }; },
  };
}

export function buildFileGraph(rootDir: string, options: AnalysisOptions = {}): FileGraph {
  return analyze(rootDir, options, {});
}

function analyze(rootDir: string, options: AnalysisOptions, cache: AnalysisCache): FileGraph {
  const absoluteRoot = path.resolve(rootDir);
  const filePaths = walkSourceFiles(absoluteRoot, options);
  const walkedSet = new Set(filePaths);
  const resolveModule = createModuleResolver(absoluteRoot);

  // File-set changes invalidate module resolution as well as parser state.
  const sameFiles = cache.filePaths?.length === filePaths.length && cache.filePaths.every((file, i) => file === filePaths[i]);
  const changedExternal = cache.externalReads && [...cache.externalReads].some(([file, text]) => readOptional(file) !== text);
  if (!cache.project || !sameFiles || changedExternal) {
    cache.project = new Project({
      skipAddingFilesFromTsConfig: true,
      compilerOptions: { allowJs: true, checkJs: false },
    });
  }
  cache.filePaths = filePaths;
  const project = cache.project;
  // Type-checker export discovery can load external declarations. Do not retain
  // them across refreshes: they are outside the walker's managed source set.
  for (const sf of project.getSourceFiles()) {
    if (!walkedSet.has(sf.getFilePath())) project.removeSourceFile(sf);
  }

  let skippedFiles = 0;
  const sourceFiles = new Map<string, SourceFile>();

  for (const filePath of filePaths) {
    try {
      let sf = project.getSourceFile(filePath);
      const overlay = sourceText(options, toFileId(absoluteRoot, filePath));
      if (sf) {
        const text = overlay ?? fs.readFileSync(filePath, "utf8");
        if (sf.getFullText() !== text) sf.replaceWithText(text);
      } else {
        sf = project.addSourceFileAtPath(filePath);
        if (overlay !== undefined && sf.getFullText() !== overlay) sf.replaceWithText(overlay);
      }
      sourceFiles.set(filePath, sf);
    } catch {
      const stale = project.getSourceFile(filePath);
      if (stale) project.removeSourceFile(stale);
      skippedFiles += 1;
    }
  }

  const nodes: FileNode[] = [];
  const rawEdges: RawEdge[] = [];
  const routes: RouteDefinition[] = [];
  const detectedCalls: Array<ReturnType<typeof collectApiCalls>[number] & { source: string }> = [];

  for (const filePath of filePaths) {
    const sourceFile = sourceFiles.get(filePath);
    if (!sourceFile) continue;
    // Config errors should reach the CLI instead of looking like missing edges.
    resolveModule.validateFile(filePath);

    const fileId = toFileId(absoluteRoot, filePath);
    let sizeBytes = 0;
    try {
      const text = sourceText(options, fileId);
      sizeBytes = text === undefined ? fs.statSync(filePath).size : Buffer.byteLength(text);
    } catch {
      // leave as 0 if stat fails
    }

    let exportsList: string[] = [];
    try {
      exportsList = getExportedNames(sourceFile);
    } catch {
      // leave as empty on failure to compute exports
    }

    nodes.push({
      id: fileId,
      extension: path.extname(filePath),
      sizeBytes,
      exports: exportsList,
      isEntryPoint: true, // corrected below once edges are known
      folder: toFolder(fileId),
    });

    try {
      rawEdges.push(...collectEdgesForFile(sourceFile, filePath, walkedSet, resolveModule));
    } catch (error) {
      if (options.strictImports) throw error;
      // if edge collection throws for this file, treat as no edges from it
    }

    try {
      routes.push(...collectRoutes(sourceFile, fileId));
    } catch {
      // a file that fails route scanning simply contributes no routes
    }

    try {
      for (const call of collectApiCalls(sourceFile)) {
        detectedCalls.push({ ...call, source: fileId });
      }
    } catch {
      // a file that fails API-call scanning simply contributes no calls
    }
  }

  const edges: ImportEdge[] = rawEdges.map((raw) => ({
    source: toFileId(absoluteRoot, raw.sourceFileAbs),
    target: toFileId(absoluteRoot, raw.targetFileAbs),
    line: raw.line,
    importedSymbols: raw.importedSymbols,
    isTypeOnly: raw.isTypeOnly,
    inCycle: false,
  }));

  const importedTargets = new Set(edges.map((e) => e.target));
  for (const node of nodes) {
    node.isEntryPoint = !importedTargets.has(node.id);
  }

  const nodeIds = nodes.map((n) => n.id);
  const cycles = tarjanSCC(nodeIds, edges);
  const sccIndexById = new Map<string, number>();
  cycles.forEach((component, idx) => {
    for (const id of component) sccIndexById.set(id, idx);
  });

  for (const edge of edges) {
    const sourceScc = sccIndexById.get(edge.source);
    const targetScc = sccIndexById.get(edge.target);
    if (sourceScc !== undefined && sourceScc === targetScc) {
      edge.inCycle = true;
    }
  }

  const { apiCalls, endpoints } = resolveApiCalls(detectedCalls, routes);

  // External declarations live in TypeScript's program even when ts-morph's
  // project file list omits them. Fingerprint them so export discovery cannot
  // silently reuse stale symbols after dependency files or manifests change.
  if (cache.retain) cache.externalReads = sourceFiles.size ? externalReads(project, filePaths) : new Map();

  return {
    root: absoluteRoot,
    nodes,
    edges,
    apiCalls,
    endpoints,
    routes,
    cycles,
    stats: {
      fileCount: nodes.length,
      edgeCount: edges.length,
      cycleCount: cycles.length,
      skippedFiles,
      apiCallCount: apiCalls.length,
      routeCount: routes.length,
    },
  };
}
