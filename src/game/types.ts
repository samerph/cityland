export type Vec2 = { x: number; y: number };

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function length(x: number, y: number): number {
  return Math.hypot(x, y);
}

export function normalize(x: number, y: number): { x: number; y: number } {
  const l = Math.hypot(x, y);
  if (l <= 1e-6) return { x: 0, y: 0 };
  return { x: x / l, y: y / l };
}
