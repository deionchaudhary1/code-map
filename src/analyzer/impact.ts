import type { FileGraph, ImportEdge } from "../types.js";

export interface Dependent {
  file: string;
  depth: number;
  via: string;
  line?: number;
}

// A single breadth-first traversal gives each importer one shortest explanation,
// even when several changed files share callers or participate in a cycle.
export function dependents(roots: string[], edges: ImportEdge[], includeTypes = true) {
  const reverse = new Map<string, ImportEdge[]>();
  for (const edge of edges) {
    if (!includeTypes && edge.isTypeOnly) continue;
    const bucket = reverse.get(edge.target);
    if (bucket) bucket.push(edge);
    else reverse.set(edge.target, [edge]);
  }
  const found = new Map<string, Dependent>();
  const changed = new Set(roots);
  const queue = [...changed];
  for (let i = 0; i < queue.length; i++) {
    const via = queue[i];
    const depth = (found.get(via)?.depth ?? 0) + 1;
    for (const { source: file, line } of reverse.get(via) ?? []) {
      if (changed.has(file) || found.has(file)) continue;
      found.set(file, { file, depth, via, line });
      queue.push(file);
    }
  }
  return found;
}

export function impactReport(graph: FileGraph, paths: string[], includeTypes = true) {
  if (!paths.length || graph.stats.skippedFiles) throw Error("Missing changes or partially read graph");
  const files = new Set(graph.nodes.map(n => n.id));
  const changed = [...new Set(paths.map(p => p.replace(/^\.\//, "")))];
  const missing = changed.filter(p => !files.has(p));
  if (missing.length) throw Error("Files outside the analyzed graph: " + missing.join(", "));
  const affected = dependents(changed, graph.edges, includeTypes);
  const tests = [...changed, ...affected.keys()].filter(name =>
    /(?:^|\/)__tests__\/|(?:^|[./])(?:test|spec)\.[cm]?[jt]sx?$/i.test(name));
  return { changed, includeTypes, dependents: [...affected.values()], tests };
}
