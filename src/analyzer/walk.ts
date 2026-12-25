import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import type { Ignore } from "ignore";

// The `ignore` package ships a CJS build whose type declarations don't
// synthesize a clean default export under NodeNext + esModuleInterop, so we
// load it via createRequire and keep the import purely for its types.
const require = createRequire(import.meta.url);
const ignoreFactory: (options?: unknown) => Ignore = require("ignore");

import { isSourceFile, SKIPPED_DIRECTORIES } from "./sourceFilter.js";
export { SOURCE_EXTENSIONS } from "./sourceFilter.js";

/** Raised when `maxFiles` is exceeded, so callers can distinguish "too big" from a real failure. */
export class TooManyFilesError extends Error {
  constructor(public readonly limit: number) {
    super(`project contains more than ${limit} source files`);
    this.name = "TooManyFilesError";
  }
}

export interface WalkOptions {
  /**
   * Abort with TooManyFilesError past this many source files. Left undefined by
   * the local CLI (no limit); the hosted server sets it, since there the walk
   * runs on someone else's machine against an untrusted upload.
   */
  maxFiles?: number;
  /** Reject directory and import extraction failures in CI. */
  strictImports?: boolean;
}

/**
 * Recursively walks `rootDir` and returns absolute paths of files with a
 * supported extension, skipping the always-ignored directories, `.d.ts`
 * files, and anything matched by a `.gitignore` in an ancestor directory.
 */
export function walkSourceFiles(rootDir: string, options: WalkOptions = {}): string[] {
  const { maxFiles } = options;
  const rules: { base: string; matcher: Ignore }[] = [];

  let exclusions: Ignore | undefined;
  function ignored(file: string, directory: boolean) {
    if (exclusions) {
      const name = path.relative(rootDir, file).split(path.sep).join("/");
      if (exclusions.ignores(directory ? name + "/" : name)) return true;
    }
    for (let i = rules.length - 1; i >= 0; i--) {
      const { base, matcher } = rules[i];
      const name = path.relative(base, file).split(path.sep).join("/");
      const result = matcher.test(directory ? name + "/" : name);
      if (result.ignored || result.unignored) return result.ignored;
    }
    return false;
  }

  const results: string[] = [];

  function walk(dir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if (options.strictImports) throw error;
      return;
    }

    // Skip symlinked ignore files, just as we skip symlinked sources.
    if (dir === rootDir && entries.some(e => e.name === ".codemapignore" && e.isFile())) {
      exclusions = ignoreFactory().add(fs.readFileSync(path.join(dir, ".codemapignore"), "utf8"));
    }
    const local = entries.some(entry => entry.name === ".gitignore" && entry.isFile());
    if (local) {
      const matcher = ignoreFactory().add(fs.readFileSync(path.join(dir, ".gitignore"), "utf8"));
      rules.push({ base: dir, matcher });
    }
    for (const entry of entries) {
      const absolutePath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
        if (ignored(absolutePath, true)) continue;
        walk(absolutePath);
        continue;
      }

      if (!entry.isFile() || !isSourceFile(entry.name) || ignored(absolutePath, false)) continue;

      results.push(absolutePath);
      if (maxFiles !== undefined && results.length > maxFiles) {
        throw new TooManyFilesError(maxFiles);
      }
    }
    if (local) rules.pop();
  }

  walk(rootDir);
  return results;
}
