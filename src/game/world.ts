import Phaser from "phaser";
import { choose, createRng, randInt, type Rng } from "./random";
import type { Vec2 } from "./types";

export const TILE = 32;
export const CHUNK_TILES = 32;

export enum TileKind {
  Grass = 0,
  Road = 1,
  Sidewalk = 2,
  Building = 3,
  PoliceStation = 4
}

export type Rect = { x: number; y: number; w: number; h: number };

export type WorldData = {
  width: number;
  height: number;
  tiles: TileKind[];

  seed: number;
  roadXs: number[]; // major vertical road start x (tile)
  roadYs: number[]; // major horizontal road start y (tile)

  roadTileIndices: number[];
  sidewalkTileIndices: number[];
  grassTileIndices: number[];

  spawns: {
    player: Vec2;
    car: Vec2;
    weapon: Vec2;
  };

  policeStation: {
    rect: Rect;
    labelWorld: Vec2;
    entranceWorld: Vec2;
    patrolWaypointsWorld: Vec2[]; // nearby road intersections (world coords)
  };
};

export function idx(x: number, y: number, w: number): number {
  return y * w + x;
}

export function xyFromIndex(i: number, w: number): { x: number; y: number } {
  const y = Math.floor(i / w);
  const x = i - y * w;
  return { x, y };
}

export function getTile(world: WorldData, x: number, y: number): TileKind {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return TileKind.Building;
  return world.tiles[idx(x, y, world.width)];
}

export function setTile(world: WorldData, x: number, y: number, kind: TileKind): void {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return;
  world.tiles[idx(x, y, world.width)] = kind;
}

export function isRoad(kind: TileKind): boolean {
  return kind === TileKind.Road;
}

export function isSidewalk(kind: TileKind): boolean {
  return kind === TileKind.Sidewalk;
}

export function isGrass(kind: TileKind): boolean {
  return kind === TileKind.Grass;
}

export function isSolid(kind: TileKind): boolean {
  return kind === TileKind.Building || kind === TileKind.PoliceStation;
}

export function tileToWorldCenter(xTile: number, yTile: number): Vec2 {
  return { x: xTile * TILE + TILE / 2, y: yTile * TILE + TILE / 2 };
}

export function worldToTile(xWorld: number, yWorld: number): { x: number; y: number } {
  return { x: Math.floor(xWorld / TILE), y: Math.floor(yWorld / TILE) };
}

type CityGenOptions = {
  width: number;
  height: number;
  seed: number;
  majorStep: number;
  border: number;
  roadW: number;
  sidewalkW: number;
};

function defaultOptions(): CityGenOptions {
  return {
    width: 256,
    height: 160,
    seed: 1337,
    majorStep: 20,
    border: 2,
    roadW: 2,
    sidewalkW: 1
  };
}

export function generateLargeCity(partial?: Partial<Pick<CityGenOptions, "width" | "height" | "seed" | "majorStep">>): WorldData {
  const base = defaultOptions();
  const opts: CityGenOptions = {
    ...base,
    ...partial
  };

  const rng = createRng(opts.seed);
  const tiles = new Array<TileKind>(opts.width * opts.height).fill(TileKind.Grass);

  const world: WorldData = {
    width: opts.width,
    height: opts.height,
    tiles,
    seed: opts.seed,
    roadXs: [],
    roadYs: [],
    roadTileIndices: [],
    sidewalkTileIndices: [],
    grassTileIndices: [],
    spawns: {
      player: { x: 0, y: 0 },
      car: { x: 0, y: 0 },
      weapon: { x: 0, y: 0 }
    },
    policeStation: {
      rect: { x: 0, y: 0, w: 0, h: 0 },
      labelWorld: { x: 0, y: 0 },
      entranceWorld: { x: 0, y: 0 },
      patrolWaypointsWorld: []
    }
  };

  // Major roads (tile positions represent start of 2-tile wide road).
  const roadStartMin = opts.border + 6;
  const roadStartMaxX = opts.width - opts.border - opts.roadW - opts.sidewalkW;
  const roadStartMaxY = opts.height - opts.border - opts.roadW - opts.sidewalkW;

  for (let x = roadStartMin; x <= roadStartMaxX; x += opts.majorStep) world.roadXs.push(x);
  for (let y = roadStartMin; y <= roadStartMaxY; y += opts.majorStep) world.roadYs.push(y);

  // Helper: mark a corridor (sidewalk + road + sidewalk) along X or Y.
  const paintVerticalCorridor = (x0: number): void => {
    for (let y = opts.border; y < opts.height - opts.border; y++) {
      // sidewalks first
      setTile(world, x0 - opts.sidewalkW, y, TileKind.Sidewalk);
      setTile(world, x0 + opts.roadW, y, TileKind.Sidewalk);
      // road tiles
      for (let dx = 0; dx < opts.roadW; dx++) setTile(world, x0 + dx, y, TileKind.Road);
    }
  };

  const paintHorizontalCorridor = (y0: number): void => {
    for (let x = opts.border; x < opts.width - opts.border; x++) {
      setTile(world, x, y0 - opts.sidewalkW, TileKind.Sidewalk);
      setTile(world, x, y0 + opts.roadW, TileKind.Sidewalk);
      for (let dy = 0; dy < opts.roadW; dy++) setTile(world, x, y0 + dy, TileKind.Road);
    }
  };

  for (const x0 of world.roadXs) paintVerticalCorridor(x0);
  for (const y0 of world.roadYs) paintHorizontalCorridor(y0);

  // Compute buildable blocks between corridors.
  const corridorW = opts.roadW + opts.sidewalkW * 2;
  const corridorLeftsX = world.roadXs.map((x0) => x0 - opts.sidewalkW);
  const corridorLeftsY = world.roadYs.map((y0) => y0 - opts.sidewalkW);

  const gapRanges = (corridorLefts: number[], max: number): Array<{ a: number; b: number }> => {
    const sorted = [...corridorLefts].sort((a, b) => a - b);
    const ranges: Array<{ a: number; b: number }> = [];
    let cursor = opts.border;
    for (const left of sorted) {
      const right = left + corridorW - 1;
      const gapA = cursor;
      const gapB = left - 1;
      if (gapB >= gapA) ranges.push({ a: gapA, b: gapB });
      cursor = right + 1;
    }
    const gapA = cursor;
    const gapB = max - opts.border - 1;
    if (gapB >= gapA) ranges.push({ a: gapA, b: gapB });
    return ranges;
  };

  const gapXs = gapRanges(corridorLeftsX, opts.width);
  const gapYs = gapRanges(corridorLeftsY, opts.height);

  // Fill blocks: mostly buildings, some parks/empty lots.
  const parkChance = 0.12;
  const emptyLotChance = 0.05;

  for (const gx of gapXs) {
    for (const gy of gapYs) {
      const bw = gx.b - gx.a + 1;
      const bh = gy.b - gy.a + 1;
      if (bw < 4 || bh < 4) continue;

      const roll = rng();
      let kind: TileKind = TileKind.Building;
      if (roll < parkChance) kind = TileKind.Grass;
      else if (roll < parkChance + emptyLotChance) kind = TileKind.Grass;

      // Leave tiny "driveways" sometimes
      const inset = kind === TileKind.Building ? 0 : randInt(rng, 0, 1);
      for (let y = gy.a + inset; y <= gy.b - inset; y++) {
        for (let x = gx.a + inset; x <= gx.b - inset; x++) {
          // Don’t overwrite corridors.
          const t = getTile(world, x, y);
          if (isRoad(t) || isSidewalk(t)) continue;
          setTile(world, x, y, kind);
        }
      }
    }
  }

  // Police station: pick a central-ish block adjacent to a major intersection.
  const stationRoadX = world.roadXs[Math.floor(world.roadXs.length / 2)] ?? roadStartMin;
  const stationRoadY = world.roadYs[Math.floor(world.roadYs.length / 2)] ?? roadStartMin;

  const nextRoadX = world.roadXs.find((x) => x > stationRoadX) ?? (stationRoadX + opts.majorStep);
  const nextRoadY = world.roadYs.find((y) => y > stationRoadY) ?? (stationRoadY + opts.majorStep);

  const blockX0 = stationRoadX + opts.roadW + opts.sidewalkW;
  const blockY0 = stationRoadY + opts.roadW + opts.sidewalkW;
  const blockX1 = Math.min(nextRoadX - opts.sidewalkW - 1, opts.width - opts.border - 1);
  const blockY1 = Math.min(nextRoadY - opts.sidewalkW - 1, opts.height - opts.border - 1);

  const stationW = Math.max(10, Math.min(14, blockX1 - blockX0 - 2));
  const stationH = Math.max(8, Math.min(12, blockY1 - blockY0 - 2));
  const stationX = blockX0 + Math.floor(((blockX1 - blockX0 + 1) - stationW) / 2);
  const stationY = blockY0 + Math.floor(((blockY1 - blockY0 + 1) - stationH) / 2);

  world.policeStation.rect = { x: stationX, y: stationY, w: stationW, h: stationH };

  for (let y = stationY; y < stationY + stationH; y++) {
    for (let x = stationX; x < stationX + stationW; x++) {
      const t = getTile(world, x, y);
      if (isRoad(t) || isSidewalk(t)) continue;
      setTile(world, x, y, TileKind.PoliceStation);
    }
  }

  world.policeStation.labelWorld = tileToWorldCenter(stationX + Math.floor(stationW / 2), stationY + Math.floor(stationH / 2));

  // Find an entrance point: nearest sidewalk around the station center.
  world.policeStation.entranceWorld = tileToWorldCenter(
    stationRoadX + opts.roadW + Math.floor(opts.sidewalkW / 2),
    stationRoadY + opts.roadW - 1
  );

  // Patrol waypoints: intersections near station.
  const intersectionWorld = (): Vec2[] => {
    const points: Vec2[] = [];
    for (const rx of world.roadXs) {
      for (const ry of world.roadYs) {
        const p = tileToWorldCenter(rx + 1, ry + 1);
        const dx = p.x - world.policeStation.labelWorld.x;
        const dy = p.y - world.policeStation.labelWorld.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= 2200 * 2200) points.push(p);
      }
    }
    return points;
  };
  world.policeStation.patrolWaypointsWorld = intersectionWorld();
  if (world.policeStation.patrolWaypointsWorld.length === 0) {
    world.policeStation.patrolWaypointsWorld = [tileToWorldCenter(stationRoadX + 1, stationRoadY + 1)];
  }

  // Border walls as buildings (solid ring).
  for (let y = 0; y < opts.height; y++) {
    for (let x = 0; x < opts.width; x++) {
      if (x < opts.border || y < opts.border || x >= opts.width - opts.border || y >= opts.height - opts.border) {
        setTile(world, x, y, TileKind.Building);
      }
    }
  }

  // Build fast lists for spawning.
  for (let i = 0; i < world.tiles.length; i++) {
    const t = world.tiles[i];
    if (t === TileKind.Road) world.roadTileIndices.push(i);
    else if (t === TileKind.Sidewalk) world.sidewalkTileIndices.push(i);
    else if (t === TileKind.Grass) world.grassTileIndices.push(i);
  }

  // Spawns near the top-left, but always on sidewalks / roads.
  const desiredPlayer = { x: opts.border + 10, y: opts.border + 18 };
  const playerTile = findClosestTile(world, (t) => t === TileKind.Sidewalk, desiredPlayer.x, desiredPlayer.y);
  const carTile = findClosestTile(world, (t) => t === TileKind.Road, desiredPlayer.x, desiredPlayer.y);

  const playerWorld = tileToWorldCenter(playerTile.x, playerTile.y);
  const carWorld = tileToWorldCenter(carTile.x, carTile.y);
  const weaponCandidates = [
    { x: playerTile.x + 1, y: playerTile.y },
    { x: playerTile.x - 1, y: playerTile.y },
    { x: playerTile.x, y: playerTile.y + 1 },
    { x: playerTile.x, y: playerTile.y - 1 },
    { x: playerTile.x + 2, y: playerTile.y },
    { x: playerTile.x - 2, y: playerTile.y }
  ];
  let weaponTile = playerTile;
  for (const c of weaponCandidates) {
    if (getTile(world, c.x, c.y) === TileKind.Sidewalk) {
      weaponTile = c;
      break;
    }
  }
  const weaponWorld = tileToWorldCenter(weaponTile.x, weaponTile.y);

  world.spawns.player = playerWorld;
  world.spawns.car = carWorld;
  world.spawns.weapon = weaponWorld;

  return world;
}

export function randomSidewalkTile(world: WorldData, rng: Rng): { x: number; y: number } {
  const i = choose(rng, world.sidewalkTileIndices);
  return xyFromIndex(i, world.width);
}

export function randomRoadTile(world: WorldData, rng: Rng): { x: number; y: number } {
  const i = choose(rng, world.roadTileIndices);
  return xyFromIndex(i, world.width);
}

export function randomSidewalkWorld(world: WorldData, rng: Rng): Vec2 {
  const t = randomSidewalkTile(world, rng);
  return tileToWorldCenter(t.x, t.y);
}

export function randomRoadWorld(world: WorldData, rng: Rng): Vec2 {
  const t = randomRoadTile(world, rng);
  return tileToWorldCenter(t.x, t.y);
}

export function findClosestTile(
  world: WorldData,
  predicate: (t: TileKind) => boolean,
  desiredXTile: number,
  desiredYTile: number
): { x: number; y: number } {
  let best = { x: desiredXTile, y: desiredYTile };
  let bestD2 = Number.POSITIVE_INFINITY;
  for (let y = 0; y < world.height; y++) {
    for (let x = 0; x < world.width; x++) {
      const t = getTile(world, x, y);
      if (!predicate(t)) continue;
      const dx = x - desiredXTile;
      const dy = y - desiredYTile;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = { x, y };
      }
    }
  }
  return best;
}

export type ChunkImage = {
  cx: number;
  cy: number;
  image: Phaser.GameObjects.Image;
};

export type ChunkLayer = {
  chunkTiles: number;
  chunkPx: number;
  chunksX: number;
  chunksY: number;
  images: ChunkImage[];
  updateCulling: (camera: Phaser.Cameras.Scene2D.Camera) => void;
};

function colorFor(kind: TileKind): number {
  switch (kind) {
    case TileKind.Grass: return 0x0f2f1a;
    case TileKind.Road: return 0x242833;
    case TileKind.Sidewalk: return 0x3a3f4b;
    case TileKind.Building: return 0x1b1414;
    case TileKind.PoliceStation: return 0x122034;
    default: return 0x000000;
  }
}

export function mergeSolidTiles(world: WorldData): Rect[] {
  const rects: Rect[] = [];

  type Run = { x: number; w: number };
  let active = new Map<string, Rect>();

  for (let y = 0; y < world.height; y++) {
    const runs: Run[] = [];

    let x = 0;
    while (x < world.width) {
      const t = getTile(world, x, y);
      if (!isSolid(t)) {
        x++;
        continue;
      }
      const x0 = x;
      x++;
      while (x < world.width && isSolid(getTile(world, x, y))) x++;
      runs.push({ x: x0, w: x - x0 });
    }

    const nextActive = new Map<string, Rect>();
    for (const run of runs) {
      const key = `${run.x},${run.w}`;
      const prev = active.get(key);
      if (prev && prev.y + prev.h === y) {
        prev.h += 1;
        nextActive.set(key, prev);
      } else {
        const r: Rect = { x: run.x, y, w: run.w, h: 1 };
        rects.push(r);
        nextActive.set(key, r);
      }
    }
    active = nextActive;
  }

  return rects;
}

export function buildMergedCollisionBodies(
  scene: Phaser.Scene,
  world: WorldData
): { group: Phaser.Physics.Arcade.StaticGroup; rectCount: number } {
  const group = scene.physics.add.staticGroup();
  const rects = mergeSolidTiles(world);

  for (const r of rects) {
    const cx = (r.x + r.w / 2) * TILE;
    const cy = (r.y + r.h / 2) * TILE;
    const zone = scene.add.zone(cx, cy, r.w * TILE, r.h * TILE);
    scene.physics.add.existing(zone, true);
    group.add(zone);
  }

  return { group, rectCount: rects.length };
}

export function createChunkLayer(scene: Phaser.Scene, world: WorldData): ChunkLayer {
  const chunkTiles = CHUNK_TILES;
  const chunkPx = chunkTiles * TILE;
  const chunksX = Math.ceil(world.width / chunkTiles);
  const chunksY = Math.ceil(world.height / chunkTiles);

  const images: ChunkImage[] = [];
  const g = scene.make.graphics({ x: 0, y: 0 }, false);

  for (let cy = 0; cy < chunksY; cy++) {
    for (let cx = 0; cx < chunksX; cx++) {
      const key = `chunk_${cx}_${cy}`;
      if (scene.textures.exists(key)) scene.textures.remove(key);

      g.clear();
      const startX = cx * chunkTiles;
      const startY = cy * chunkTiles;
      const endX = Math.min(startX + chunkTiles, world.width);
      const endY = Math.min(startY + chunkTiles, world.height);

      for (let y = startY; y < endY; y++) {
        for (let x = startX; x < endX; x++) {
          const kind = getTile(world, x, y);
          g.fillStyle(colorFor(kind), 1);
          g.fillRect((x - startX) * TILE, (y - startY) * TILE, TILE, TILE);

          if (kind === TileKind.Road) {
            // Simple road detail: dashed lane marks for horizontal and vertical roads.
            // Light border line
            g.lineStyle(1, 0x111319, 1);
            g.strokeRect((x - startX) * TILE + 1, (y - startY) * TILE + 1, TILE - 2, TILE - 2);
            if (x % 2 === 0 && y % 2 === 0) {
              g.fillStyle(0xb7b7b7, 0.35);
              g.fillRect((x - startX) * TILE + 12, (y - startY) * TILE + 15, 8, 2);
            }
          } else if (isSolid(kind)) {
            g.lineStyle(1, kind === TileKind.PoliceStation ? 0x2a4a7a : 0x2c1e1e, 1);
            g.strokeRect((x - startX) * TILE + 1, (y - startY) * TILE + 1, TILE - 2, TILE - 2);
          } else if (kind === TileKind.Sidewalk) {
            g.lineStyle(1, 0x2c2f3a, 1);
            g.strokeRect((x - startX) * TILE + 1, (y - startY) * TILE + 1, TILE - 2, TILE - 2);
          }
        }
      }

      g.generateTexture(key, chunkPx, chunkPx);
      const image = scene.add.image(startX * TILE, startY * TILE, key).setOrigin(0, 0).setDepth(0);
      images.push({ cx, cy, image });
    }
  }

  g.destroy();

  let lastCulled = { minCx: -999, maxCx: -999, minCy: -999, maxCy: -999 };

  const updateCulling = (camera: Phaser.Cameras.Scene2D.Camera): void => {
    const view = camera.worldView;
    const margin = chunkPx * 1.25;
    const minCx = Math.floor((view.x - margin) / chunkPx);
    const maxCx = Math.floor((view.right + margin) / chunkPx);
    const minCy = Math.floor((view.y - margin) / chunkPx);
    const maxCy = Math.floor((view.bottom + margin) / chunkPx);

    if (
      minCx === lastCulled.minCx &&
      maxCx === lastCulled.maxCx &&
      minCy === lastCulled.minCy &&
      maxCy === lastCulled.maxCy
    ) {
      return;
    }

    lastCulled = { minCx, maxCx, minCy, maxCy };

    for (const c of images) {
      c.image.setVisible(c.cx >= minCx && c.cx <= maxCx && c.cy >= minCy && c.cy <= maxCy);
    }
  };

  return { chunkTiles, chunkPx, chunksX, chunksY, images, updateCulling };
}
