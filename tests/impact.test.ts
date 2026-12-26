import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fixture } from "./helpers.js";
import { importImpact, importPath, type Dependent } from "../web/src/impact.js";
import type { GraphLink } from "../web/src/graphModel.js";

function edge(source: string, target: string, isTypeOnly = false): GraphLink {
  return { kind: "import", source, target, linkId: source + target, importedSymbols: [],
    inCycle: false, isTypeOnly, line: 3 };
}

test("impact counts unique importers, follows shortest paths and excludes cycles and topics", () => {
  const links: GraphLink[] = [
    edge("a", "root"), edge("a", "root"), edge("root", "a"), edge("a", "a"),
    edge("b", "a"), edge("c", "b"), edge("c", "root", true),
    {kind: "membership", source: "topic", target: "root", linkId: "membership"},
    {kind: "api", source: "remote", target: "root", linkId: "call", id: "call",
      url: "/", method: "GET", isDynamic: false, client: "fetch", line: 2},
  ];
  const all = importImpact("root", links);
  assert.deepEqual([...all.keys()], ["a", "c", "b"]);
  assert.deepEqual(importPath("c", all), ["c", "root"]);
  const values = importImpact("root", links, false);
  assert.deepEqual(importPath("c", values), ["c", "b", "a", "root"]);
  assert.equal(values.get("c")?.depth, 3);
  assert.equal(importImpact("missing", links).size, 0);
});

test("impact traverses 20,000 files without recursion or materializing every path", () => {
  const impact = importImpact("0", Array.from({ length: 19999 }, (_, i) => edge(String(i + 1), String(i))));
  assert.equal(impact.size, 19999);
  assert.equal(importPath("19999", impact).length, 20000);
});

test("multi-file CLI reports nearest changes and unique candidate tests or rejects the input", t => {
  const root = fixture(t, {
    "a.ts": 'export type T = string; import "./b";',
    "b.ts": 'import "./a";',
    "lib.ts": 'export * from "./a";',
    "app.test.ts": 'import "./lib";\nimport "./b";',
    "__tests__/types.ts": 'import type { T } from "../a";',
    "more.spec.ts": 'import "./lib";',
    "new.test.ts": 'export {};',
    "unrelated.test.ts": 'export {};',
  });
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", root,
      "--impact", "./a.ts", "b.ts", "a.ts", "new.test.ts", ...args, "--json"],
      { encoding: "utf8", timeout: 15000 });
    assert.ok(result.stdout, result.stderr);
    return { status: result.status, report: JSON.parse(result.stdout) };
  };
  const {status, report} = run();
  assert.equal(status, 0);
  assert.deepEqual(report.changed, ["a.ts", "b.ts", "new.test.ts"]);
  assert.equal(report.dependents.length, 4);
  assert.deepEqual(report.dependents.find((r: Dependent) => r.file === "app.test.ts"),
    {file:"app.test.ts", via:"b.ts", line:2, depth:1});
  assert.deepEqual(report.tests.sort(), ["__tests__/types.ts","app.test.ts","more.spec.ts","new.test.ts"]);
  assert.deepEqual(run("--no-types").report.tests.sort(), ["app.test.ts","more.spec.ts","new.test.ts"]);
  assert.equal(run("missing.ts").status, 2);
  assert.equal(run("--check", "policy.json").status, 2);
});
