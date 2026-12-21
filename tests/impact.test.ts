import test from "node:test";
import assert from "node:assert/strict";
import { importImpact, importPath } from "../web/src/impact.js";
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
