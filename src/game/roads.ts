import type { Vec2 } from "./types";
import { tileToWorldCenter, type WorldData } from "./world";

export type RoadNode = {
  ix: number;
  iy: number;
  world: Vec2;
  neighbors: number[];
};

export type RoadGraph = {
  nodes: RoadNode[];
  keyToIndex: Map<string, number>;
  nodeIndex: (ix: number, iy: number) => number | undefined;
};

function key(ix: number, iy: number): string {
  return `${ix},${iy}`;
}

export function buildRoadGraph(world: WorldData): RoadGraph {
  const nodes: RoadNode[] = [];
  const keyToIndex = new Map<string, number>();

  for (let ix = 0; ix < world.roadXs.length; ix++) {
    for (let iy = 0; iy < world.roadYs.length; iy++) {
      const wx = world.roadXs[ix] + 1;
      const wy = world.roadYs[iy] + 1;
      const worldPos = tileToWorldCenter(wx, wy);
      const n: RoadNode = { ix, iy, world: worldPos, neighbors: [] };
      const i = nodes.length;
      nodes.push(n);
      keyToIndex.set(key(ix, iy), i);
    }
  }

  const nodeIndex = (ix: number, iy: number): number | undefined => keyToIndex.get(key(ix, iy));

  // Neighbor links (grid).
  for (const n of nodes) {
    const candidates: Array<[number, number]> = [
      [n.ix - 1, n.iy],
      [n.ix + 1, n.iy],
      [n.ix, n.iy - 1],
      [n.ix, n.iy + 1]
    ];
    for (const [cx, cy] of candidates) {
      const ni = nodeIndex(cx, cy);
      if (ni === undefined) continue;
      n.neighbors.push(ni);
    }
  }

  return { nodes, keyToIndex, nodeIndex };
}

export function closestRoadNodeIndex(graph: RoadGraph, pos: Vec2): number {
  let best = 0;
  let bestD2 = Number.POSITIVE_INFINITY;
  for (let i = 0; i < graph.nodes.length; i++) {
    const p = graph.nodes[i].world;
    const dx = p.x - pos.x;
    const dy = p.y - pos.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = i;
    }
  }
  return best;
}

