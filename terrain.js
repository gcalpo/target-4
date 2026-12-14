// terrain.js — per-game terrain heightfields.
// Each type is a sum of sine waves with random phases, so every game with
// the same terrain type gets a freshly sculpted battlefield. The height
// function is used by physics (shell impacts), tank placement, and the
// rendered ground mesh.

export const TERRAIN_TYPES = ['flat', 'hills', 'mountains', 'peaks'];

export const TERRAIN_LABELS = {
  flat: 'Flat',
  hills: 'Gentle Hills',
  mountains: 'Mountains',
  peaks: 'Peaks',
};

// Returns height(x, z) in world units. Flat land is exactly 0 (the historic
// behavior); gentle hills are proper rolling highlands around ±100; the
// mountains type rears up to ±235 with jagged, tightly-spaced ridges; peaks
// go beyond that — near-vertical country up to ±350, with an extra
// high-frequency layer making the slopes even more brutal.
export function makeTerrain(type) {
  if (type === 'flat') return () => 0;
  const p1 = Math.random() * Math.PI * 2;
  const p2 = Math.random() * Math.PI * 2;
  const p3 = Math.random() * Math.PI * 2;
  const p4 = Math.random() * Math.PI * 2;
  if (type === 'peaks') {
    return (x, z) =>
      170 * Math.sin(x / 175 + p1) * Math.cos(z / 155 + p2) +
      90 * Math.sin((x - z) / 90 + p3) +
      50 * Math.sin((x + z) / 42 + p4) +
      25 * Math.sin((x - z) / 19) +
      14 * Math.sin((x + z) / 9); // extra-fine jaggedness on the slopes
  }
  if (type === 'mountains') {
    return (x, z) =>
      130 * Math.sin(x / 210 + p1) * Math.cos(z / 190 + p2) +
      60 * Math.sin((x - z) / 120 + p3) +
      30 * Math.sin((x + z) / 55 + p4) +
      15 * Math.sin((x - z) / 27); // high-frequency jaggedness on the slopes
  }
  // 'hills' (and anything unknown): broad rolling highlands
  return (x, z) =>
    70 * Math.sin(x / 240 + p1) * Math.cos(z / 280 + p2) +
    28 * Math.sin((x + z) / 130 + p3);
}