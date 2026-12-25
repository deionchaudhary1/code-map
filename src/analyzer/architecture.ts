import type { FileGraph } from "../types.js";
import { tarjanSCC } from "./scc.js";

interface Boundary { name: string; from: string; to: string }
interface Policy { noCycles: boolean; includeTypes: boolean; forbid: Boundary[] }

function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Expected a rules object");
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw Error("Unknown architecture field: " + key);
  }
  return value as Record<string, unknown>;
}

function location(value: unknown) {
  if (typeof value !== "string" || !value.trim() || /[\\*?]/.test(value) ||
      value.split("/").some(part => !part || part === "." || part === "..")) {
    throw Error("Use a repository-relative path without wildcards or trailing slashes");
  }
  return value;
}

export function parsePolicy(raw: unknown): Policy {
  const { noCycles = false, includeTypes = true, forbid = [] } = object(raw, ["noCycles", "includeTypes", "forbid"]);
  if (typeof noCycles !== "boolean" || typeof includeTypes !== "boolean" || !Array.isArray(forbid)) {
    throw Error("Expected boolean noCycles and includeTypes and an array of forbidden imports");
  }
  if (!noCycles && !forbid.length) throw Error("Enable noCycles or supply forbidden imports");
  const names = new Set<string>();
  const rules = forbid.map(rule => {
    const { name, from, to } = object(rule, ["name", "from", "to"]);
    if (typeof name !== "string" || !name.trim() || names.has(name)) throw Error("Use unique nonempty rule names");
    names.add(name);
    return { name, from: location(from), to: location(to) };
  });
  return { noCycles, includeTypes, forbid: rules };
}

function matches(file: string, prefix: string) {
  return file === prefix || file.startsWith(prefix + "/");
}

export function checkArchitecture(graph: FileGraph, policy: Policy) {
  if (!graph.nodes.length || graph.stats.skippedFiles) throw Error("Cannot check an empty or partially read graph");
  const ids = graph.nodes.map(n => n.id);
  const edges = graph.edges.filter(edge => policy.includeTypes || !edge.isTypeOnly);
  const violations = [];
  for (const rule of policy.forbid) {
    for (const prefix of [rule.from, rule.to]) {
      if (!ids.some(id => matches(id, prefix))) throw Error("No source files match " + prefix);
    }
    for (const edge of edges) {
      if (matches(edge.source, rule.from) && matches(edge.target, rule.to)) {
        violations.push({ rule: rule.name, source: edge.source, line: edge.line, target: edge.target });
      }
    }
  }
  const cycles = policy.noCycles ? tarjanSCC(ids, edges).map(group => group.sort()) : [];
  return { files: ids.length, imports: edges.length, violations, cycles, passed: !violations.length && !cycles.length };
}
