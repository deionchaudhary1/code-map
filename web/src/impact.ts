import type { GraphLink } from "./graphModel";
import { dependents, type Dependent } from "../../src/analyzer/impact";
export type { Dependent };

export function importImpact(root: string, links: GraphLink[], includeTypes = true) {
  return dependents([root], links.filter(link => link.kind === "import"), includeTypes);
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
