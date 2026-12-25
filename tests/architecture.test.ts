import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fixture } from "./helpers.js";
import { tarjanSCC } from "../src/analyzer/scc.js";
import { checkArchitecture, parsePolicy } from "../src/analyzer/architecture.js";
import { buildFileGraph } from "../src/analyzer/index.js";

test("deep paths and one giant component are stack safe", () => {
  const nodes = Array.from({length: 20000}, (_, i) => String(i));
  const edges = nodes.slice(1).map((target, i) => ({source: nodes[i], target}));
  assert.deepEqual(tarjanSCC(nodes, edges), []);
  edges.push({source: nodes[19999], target: nodes[0]});
  assert.deepEqual(tarjanSCC(nodes, edges), [[...nodes].reverse()]);
});

test("type-only imports can break cycles and path boundaries are segment aware", t => {
  const graph = buildFileGraph(fixture(t, {
    "lib/core.ts": 'export type T = string;\nimport "./ui";',
    "lib/ui.ts": 'import type { T } from "./core";',
    "lib-extra/ui.ts": 'import "../lib/ui";',
  }));
  const forbid = [{name:"layer", from:"lib", to:"lib/ui.ts"}];
  const result = checkArchitecture(graph, parsePolicy({noCycles:true, forbid}));
  assert.deepEqual(result.cycles, [["lib/core.ts","lib/ui.ts"]]);
  assert.deepEqual(result.violations, [{rule:"layer", source:"lib/core.ts", line:2, target:"lib/ui.ts"}]);
  assert.equal(checkArchitecture(graph, parsePolicy({noCycles:true, includeTypes:false})).passed, true);
  assert.throws(() => checkArchitecture(graph, parsePolicy({forbid:[{...forbid[0],from:"missing"}]})));
  for (const input of [{}, {noCycle:true}, {noCycles:"false"}, {forbid:[...forbid,...forbid]}]) {
    assert.throws(() => parsePolicy(input));
  }
});

test("CI command exits with 0/1/2 and emits one JSON document", t => {
  const root = fixture(t, {
    "src/a.ts": 'import "../b";', "b.ts": "export const b=1;",
    "pass.json": '{"noCycles":true}', "bad.json":"{}",
    "fail.json": '{"forbid":[{"name":"layer","from":"src","to":"b.ts"}]}',
  });
  for (const [name,status] of [["pass",0],["fail",1],["bad",2]] as const) {
    const run = spawnSync(process.execPath, ["--import","tsx","src/cli.ts",root,"--check",root+"/"+name+".json","--json"],
      {encoding:"utf8",timeout:15000});
    assert.equal(run.status,status,run.stderr);
    assert.equal(JSON.parse(run.stdout).passed,status === 0);
  }
});
