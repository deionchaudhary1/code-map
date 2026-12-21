import path from "node:path";

export const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
export const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", "dist", "build", "coverage"]);

export function isSourceFile(name: string): boolean {
  return !name.endsWith(".d.ts") && SOURCE_EXTENSIONS.has(path.extname(name));
}
