// terrain.js — per-game terrain heightfields.
// Each type is a sum of sine waves with random phases, so every game with
// the same terrain type gets a freshly sculpted battlefield. The height
// function is used by physics (shell impacts), tank placement, and the
// rendered ground mesh.

export const TERRAIN_TYPES = ['flat', 'hills', 'mountains'];

export const TERRAIN_LABELS = {
  flat: 'Flat',
  hills: 'Gentle Hills',
  mountains: 'Mountainous',
};

// Returns height(x, z) in world units. Flat land is exactly 0 (the historic
// behavior); gentle hills are proper rolling highlands around ±100; the
// mountainous type rears up to ±160 with steep, tightly-spaced ridges.
export function makeTerrain(type) {
  if (type === 'flat') return () => 0;
  const p1 = Math.random() * Math.PI * 2;
  const p2 = Math.random() * Math.PI * 2;
  const p3 = Math.random() * Math.PI * 2;
  const p4 = Math.random() * Math.PI * 2;
  if (type === 'mountains') {
    return (x, z) =>
      95 * Math.sin(x / 250 + p1) * Math.cos(z / 220 + p2) +
      45 * Math.sin((x - z) / 150 + p3) +
      22 * Math.sin((x + z) / 70 + p4);
  }
  // 'hills' (and anything unknown): broad rolling highlands
  return (x, z) =>
    70 * Math.sin(x / 240 + p1) * Math.cos(z / 280 + p2) +
    28 * Math.sin((x + z) / 130 + p3);
}