// terrain.js — per-game terrain heightfields.
// Each type is a fractal sum of seeded value-noise octaves — soft fBm for
// the hills, ridged multifractal (with a light domain warp so ridge lines
// wander) for mountains and peaks — so every game with the same terrain type
// gets a freshly sculpted, organic battlefield. The old sine-wave sums
// repeated on fixed wavelengths, which tiled visibly on larger maps; noise
// has no period at all. The height function is used by physics (shell
// impacts), tank placement, and the rendered ground mesh.

export const TERRAIN_TYPES = ['flat', 'hills', 'mountains', 'peaks'];

export const TERRAIN_LABELS = {
  flat: 'Flat',
  hills: 'Gentle Hills',
  mountains: 'Mountains',
  peaks: 'Peaks',
};

// --- seeded 2D value noise -------------------------------------------------
// A deterministic lattice hash blended through a quintic fade: smooth slopes,
// repeatable within one game, and freshly random per game — every terrain
// instance draws its own seed, so each battlefield is sculpted anew.

function hash2(ix, iz, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296; // [0, 1)
}

// Value noise at (x, z) in [-1, 1]: bilinear blend of the four lattice
// corners through a quintic (C1-smooth) fade.
function noise2(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return (a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz) * 2 - 1;
}

// Fractal Brownian motion: octaves of value noise stacked at doubling
// frequency and halving amplitude — soft, rolling country. Returns [-1, 1].
function fbm(x, z, seed, octaves) {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x * freq, z * freq, seed + i * 101);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

// Ridged multifractal: every octave turns |noise| into a crest, and the
// square sharpens ridge lines and deepens the valleys between them — the
// classic organic-mountain recipe. The -0.8 (rather than -1) recenters the
// crest-heavy distribution around zero, so lowlands and peaks balance; the
// rare theoretical ceiling is +1.2, the floor -0.8.
function ridged(x, z, seed, octaves) {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise2(x * freq, z * freq, seed + i * 101));
    sum += amp * n * n;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return (sum / norm) * 2 - 0.8;
}

// Returns height(x, z) in world units. Flat land is exactly 0 (the historic
// behavior); gentle hills are rolling highlands with layered variety — a
// broad swell under a medium ripple — topping out well below the mountains;
// the mountains type rears up to ±235 with wandering, sharply-ridged ranges;
// peaks go beyond that — near-vertical country up to ±350, with tighter
// ridges, a stronger warp, and an extra ultra-fine octave on the slopes.
export function makeTerrain(type) {
  if (type === 'flat') return () => 0;
  // Fresh seed per game — the whole field is sculpted anew.
  const seed = (Math.random() * 0x40000000) | 0;

  if (type === 'peaks') {
    // A slow warp field bends the sample point before the ridges are cut,
    // so no ridge line ever runs straight for long.
    return (x, z) => {
      const wx = x + noise2(x / 650 + 31.7, z / 650, seed + 7) * 210;
      const wz = z + noise2(x / 650, z / 650 + 17.3, seed + 13) * 210;
      const ridges = ridged(wx / 300, wz / 300, seed, 6);
      const carrier = fbm(wx / 900, wz / 900, seed + 31, 4);
      return 460 * (0.62 * ridges + 0.38 * carrier);
    };
  }

  if (type === 'mountains') {
    return (x, z) => {
      const wx = x + noise2(x / 800 + 31.7, z / 800, seed + 7) * 150;
      const wz = z + noise2(x / 800, z / 800 + 17.3, seed + 13) * 150;
      const ridges = ridged(wx / 430, wz / 430, seed, 5);
      const carrier = fbm(wx / 1100, wz / 1100, seed + 31, 4);
      return 330 * (0.6 * ridges + 0.4 * carrier);
    };
  }

  // 'hills' (and anything unknown): broad, soft rolling highlands with more
  // altitude variety than a single noise layer — a slow, wide swell carries
  // the big rises and falls, while a finer ripple of undulations rides on
  // top so no two stretches of country look alike. Still plain fBm: no
  // ridges, no warp, nothing garish — even the tallest crest stays below
  // the mountains' typical floor, and short of the snow line.
  return (x, z) => {
    const swell = fbm(x / 1000, z / 1000, seed, 4);
    const ripple = fbm(x / 430, z / 430, seed + 17, 4);
    return 155 * swell + 75 * ripple;
  };
}