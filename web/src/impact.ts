import type { GraphLink } from "./graphModel";

type Import = Extract<GraphLink, { kind: "import" }>;
export interface Dependent {
  file: string;
  depth: number;
  via: string;
  line?: number;
}

// One predecessor per file keeps even a long chain linear in space.
// Only traverse visible static imports. HTTP links and topics are different relationships.
export function importImpact(root: string, links: GraphLink[], includeTypes = true) {
  const reverse = new Map<string, Import[]>();
  for (const link of links) {
    if (link.kind !== "import" || (!includeTypes && link.isTypeOnly)) continue;
    const bucket = reverse.get(link.target);
    if (bucket) bucket.push(link);
    else reverse.set(link.target, [link]);
  }
  const found = new Map<string, Dependent>();
  const queue = [root];
  for (let i = 0; i < queue.length; i++) {
    const via = queue[i];
    const depth = (found.get(via)?.depth ?? 0) + 1;
    for (const { source: file, line } of reverse.get(via) ?? []) {
      if (file === root || found.has(file)) continue;
      found.set(file, { file, depth, via, line });
      queue.push(file);
    }
  }
  return found;
}

export function importPath(file: string, impact: Map<string, Dependent>) {
  const path = [file];
  let step = impact.get(file);
  while (step) {
    path.push(step.via);
    step = impact.get(step.via);
  }
  return path;
}
