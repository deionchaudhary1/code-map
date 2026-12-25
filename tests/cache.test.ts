import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildFileGraph, createFileGraphAnalyzer } from "../src/analyzer/index.js";
import { fixture } from "./helpers.js";

test("cached analysis equals fresh graphs through buffers, exports, disk edits and structural changes", (t) => {
  const root = fixture(t, {
    "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@lib": ["b.ts"] } } }),
    "a.ts": 'export * from "./b"; import { b } from "@lib"; fetch("/api/b");',
    "b.ts": "export const b = 1;",
    "routes.ts": 'app.get("/api/b", handler);',
  });
  const cached = createFileGraphAnalyzer(root);
  function compare(sourceTexts: Record<string, string> = {}) {
    assert.deepEqual(cached.analyze({ sourceTexts }), buildFileGraph(root, { sourceTexts }));
  }
  compare();
  const first = cached.analyze();
  compare({ "a.ts": '\nexport * from "./b";\nexport function typing() {\n', "b.ts": "export const fresh = 2;" });
  compare({ "b.ts": "export const newer = 3;" });
  assert.ok(cached.analyze({ sourceTexts: { "b.ts": "export const newer = 3;" } }).nodes.find((n) => n.id === "a.ts")!.exports.includes("newer"));
  compare();
  assert.deepEqual(first, buildFileGraph(root), "returned graphs must remain immutable snapshots");
  const before = fs.statSync(path.join(root, "b.ts"));
  fs.writeFileSync(path.join(root, "b.ts"), "export const c = 2;");
  fs.utimesSync(path.join(root, "b.ts"), before.atime, before.mtime);
  compare();
  fs.writeFileSync(path.join(root, "routes.ts"), 'app.post("/api/c", handler);');
  compare();
  fs.writeFileSync(path.join(root, "new.ts"), 'import "./a"; export const newValue = 1;');
  compare();
  fs.renameSync(path.join(root, "b.ts"), path.join(root, "renamed.ts"));
  compare();
  fs.writeFileSync(path.join(root, ".gitignore"), "new.ts\n");
  compare({ "new.ts": "export const ignored = 1;" });
  fs.unlinkSync(path.join(root, "renamed.ts"));
  compare();
  fs.writeFileSync(path.join(root, "b.ts"), "export const restored = 1;");
  compare();
  cached.reset();
  compare();
});

test("cached analysis refreshes aliases and recovers after limits and malformed configs", (t) => {
  const root = fixture(t, {
    "tsconfig.base.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@lib": ["b.ts"] } } }),
    "tsconfig.json": JSON.stringify({ extends: "./tsconfig.base.json" }),
    "a.ts": 'import "@lib";', "b.ts": "export const b = 1;", "c.ts": "export const c = 1;",
  });
  const cached = createFileGraphAnalyzer(root);
  assert.equal(cached.analyze().edges[0].target, "b.ts");
  fs.writeFileSync(path.join(root, "tsconfig.base.json"), JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@lib": ["c.ts"] } } }));
  assert.deepEqual(cached.analyze(), buildFileGraph(root));
  assert.equal(cached.analyze().edges[0].target, "c.ts");
  assert.throws(() => cached.analyze({ maxFiles: 1 }), /more than 1/);
  fs.writeFileSync(path.join(root, "tsconfig.json"), "{");
  assert.throws(() => cached.analyze(), /tsconfig.json/);
  fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ extends: "./tsconfig.base.json" }));
  assert.deepEqual(cached.analyze(), buildFileGraph(root));
});

test("cached export discovery does not retain stale external declarations", (t) => {
  const root = fixture(t, {
    "main.ts": 'export * from "pkg";',
    "node_modules/pkg/package.json": JSON.stringify({ types: "index.d.ts" }),
    "node_modules/pkg/index.d.ts": "export declare const original: number;",
  });
  const cached = createFileGraphAnalyzer(root);
  assert.deepEqual(cached.analyze(), buildFileGraph(root));
  fs.writeFileSync(path.join(root, "node_modules/pkg/index.d.ts"), "export declare const changed: number;");
  assert.deepEqual(cached.analyze(), buildFileGraph(root));
  assert.deepEqual(cached.analyze().nodes[0].exports, ["changed"]);
  fs.writeFileSync(path.join(root, "node_modules/pkg/other.d.ts"), "export declare const redirected: number;");
  fs.writeFileSync(path.join(root, "node_modules/pkg/package.json"), JSON.stringify({ types: "other.d.ts" }));
  assert.deepEqual(cached.analyze(), buildFileGraph(root));
  assert.deepEqual(cached.analyze().nodes[0].exports, ["redirected"]);
});

test("nested ignore files scope overrides and invalidate cached file sets", (t) => {
  const root = fixture(t, {
    ".gitignore": "*.gen.ts\n",
    "other/skip.gen.ts": "",
    "pkg/.gitignore": "!keep.gen.ts\n/build-me.ts\n",
    "pkg/keep.gen.ts": "export const keep=1;",
    "pkg/build-me.ts": "",
    "pkg/sub/build-me.ts": "",
    "pkg/sub/.gitignore": "hidden/\n",
    "pkg/sub/hidden/data.ts": "",
  });
  const cached = createFileGraphAnalyzer(root);
  const ids = () => {
    const graph = cached.analyze();
    assert.deepEqual(graph, buildFileGraph(root));
    return graph.nodes.map(node => node.id).sort();
  };
  assert.deepEqual(ids(), ["pkg/keep.gen.ts", "pkg/sub/build-me.ts"]);
  fs.writeFileSync(path.join(root, "pkg/.gitignore"), "sub/\n");
  assert.deepEqual(ids(), ["pkg/build-me.ts"]);
});

test("workspace exclusions update cached maps without overriding git exclusions", t => {
  const root = fixture(t, {
    "src/app.ts": "", "lib/tool.min.mjs": "", "lib/keep.min.mjs": "",
    "lib/debug.ts": "", "lib/.gitignore": "debug.ts\n",
    ".codemapignore": "*.min.mjs\n!lib/keep.min.mjs\n!lib/debug.ts\n"
  });
  const analyzer = createFileGraphAnalyzer(root);
  assert.deepEqual(analyzer.analyze().nodes.map(n => n.id).sort(), ["lib/keep.min.mjs","src/app.ts"]);
  fs.writeFileSync(path.join(root, ".codemapignore"), "src/\n");
  const graph = analyzer.analyze();
  assert.deepEqual(graph, buildFileGraph(root));
  assert.deepEqual(graph.nodes.map(n => n.id).sort(), ["lib/keep.min.mjs","lib/tool.min.mjs"]);
});
