export type Rng = () => number;

// Deterministic RNG (Mulberry32). Good enough for procedural generation and AI.
export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    // https://stackoverflow.com/a/47593316
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randInt(rng: Rng, minInclusive: number, maxInclusive: number): number {
  const span = maxInclusive - minInclusive + 1;
  return minInclusive + Math.floor(rng() * span);
}

export function choose<T>(rng: Rng, items: readonly T[]): T {
  if (items.length === 0) throw new Error("choose() called with empty array");
  return items[Math.floor(rng() * items.length)];
}

