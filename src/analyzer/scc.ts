// Tarjan's strongly-connected-components algorithm over a directed graph
// expressed as node ids + edges. Used to detect circular imports.

export interface GraphEdgeLike {
  source: string;
  target: string;
}

/**
 * Returns the list of strongly connected components (each an array of node
 * ids) for the graph formed by `nodeIds` and `edges`. Components of size 1
 * are only returned when that node has a self-edge (source === target),
 * since a lone node with no self-loop is not a cycle.
 */
export function tarjanSCC(nodeIds: string[], edges: GraphEdgeLike[]): string[][] {
  const adjacency = new Map<string, string[]>();
  for (const id of nodeIds) adjacency.set(id, []);
  for (const edge of edges) {
    const list = adjacency.get(edge.source);
    if (list) list.push(edge.target);
  }

  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const result: string[][] = [];

  const selfEdgeNodes = new Set<string>();
  for (const edge of edges) {
    if (edge.source === edge.target) selfEdgeNodes.add(edge.source);
  }

  // Keep DFS frames separate from Tarjan's component stack. Large workspaces
  // can have import chains deeper than the JavaScript call stack.
  const frames: { id: string; next: number }[] = [];
  function enter(id: string) {
    indices.set(id, index);
    lowlink.set(id, index++);
    stack.push(id);
    onStack.add(id);
    frames.push({ id, next: 0 });
  }

  for (const root of nodeIds) {
    if (indices.has(root)) continue;
    enter(root);
    while (frames.length) {
      const frame = frames[frames.length - 1];
      const v = frame.id;
      const neighbors = adjacency.get(v) ?? [];
      if (frame.next < neighbors.length) {
        const w = neighbors[frame.next++];
        if (!indices.has(w)) enter(w);
        else if (onStack.has(w)) lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
        continue;
      }

      frames.pop();
      const parent = frames[frames.length - 1]?.id;
      if (parent !== undefined) lowlink.set(parent, Math.min(lowlink.get(parent)!, lowlink.get(v)!));
      if (lowlink.get(v) !== indices.get(v)) continue;
      const component: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      if (component.length > 1 || selfEdgeNodes.has(v)) result.push(component);
    }
  }
  return result;
}
