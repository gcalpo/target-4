// ai.js — CPU opponent

import { Physics } from './physics.js';

export const AI = {
  // Builds a shot toward the player: mostly accurate, but imperfect.
  // Elevation hovers in a realistic 38–55° band; speed is scaled off the
  // ideal ballistic solution for the current distance with ~±18% error.
  // The CPU partially compensates for wind drift on its shots.
  computeShot(cpu, player, wind = null) {
    const base = Math.atan2(player.z - cpu.z, player.x - cpu.x);
    const err = (Math.random() - 0.5) * 0.12; // radians of aim noise
    const elevation = 38 + Math.random() * 17;
    const elRad = (elevation * Math.PI) / 180;
    const dist = Math.hypot(player.x - cpu.x, player.z - cpu.z);
    // Range formula for level ground: R = v^2 * sin(2*el) / g
    const vIdeal = Math.sqrt((dist * Physics.GRAVITY) / Math.max(0.3, Math.sin(2 * elRad)));
    let speed = vIdeal * (0.85 + Math.random() * 0.35);
    if (wind) {
      // Tailwind → extra speed; headwind → less. ~80% wind-aware.
      const windAlong = Math.cos(wind.angle - base) * wind.strength;
      speed = Math.max(200, speed - windAlong * 0.8);
    }
    return { bearing: base + err, elevation, speed };
  },
};