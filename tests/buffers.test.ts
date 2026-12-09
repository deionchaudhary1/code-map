import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFileGraph, buildSymbolGraph } from "../src/analyzer/index.js";

test("unsaved source overlays update imports, exports and symbols without changing disk", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "code-map-buffers-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "a.ts"), "export function original() {}\n");
  fs.writeFileSync(path.join(root, "b.ts"), "export const b = 1;\n");
  fs.writeFileSync(path.join(root, ".gitignore"), "ignored.ts\n");
  fs.writeFileSync(path.join(root, "ignored.ts"), "export {};\n");
  const sourceTexts = {
    "a.ts": '\nimport { b } from "./b.js";\nexport function typing() { return b;\n',
    "b.ts": "export function fresh() {}\n",
    "ignored.ts": "export function hidden() {}",
    "not-on-disk.ts": "export {};",
    "../outside.ts": "export {};",
  };
  const graph = buildFileGraph(root, { sourceTexts });
  assert.equal(graph.stats.fileCount, 2);
  assert.deepEqual(graph.edges.map(({ source, target, line }) => ({ source, target, line })), [{ source: "a.ts", target: "b.ts", line: 2 }]);
  assert.ok(graph.nodes.find((node) => node.id === "b.ts")!.exports.includes("fresh"));
  assert.equal(graph.nodes.find((node) => node.id === "a.ts")!.sizeBytes, Buffer.byteLength(sourceTexts["a.ts"]));
  const symbols = buildSymbolGraph(root, "a.ts", { sourceTexts });
  assert.equal(symbols.nodes[0].name, "typing");
  assert.equal(symbols.nodes[0].startLine, 3);
  assert.equal(fs.readFileSync(path.join(root, "a.ts"), "utf8"), "export function original() {}\n");
  assert.equal(buildFileGraph(root).edges.length, 0, "removing overlays restores disk snapshot");
  assert.equal(buildSymbolGraph(root, "a.ts").nodes[0].name, "original");
});
