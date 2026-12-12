// ai.js — CPU opponent

import { Physics } from './physics.js';
import { INTEL } from './personalities.js';

export const AI = {
  // Builds a shot toward the given target: mostly accurate, but imperfect.
  // Elevation hovers in a realistic 38–55° band. The `intel` tier (see
  // personalities.js) scales the aim noise, the velocity error, and how
  // much of the wind drift the CPU compensates for. Defaults to Soldier.
  computeShot(cpu, target, wind = null, intel = null) {
    const tier = intel || INTEL.soldier;
    const base = Math.atan2(target.z - cpu.z, target.x - cpu.x);
    const err = (Math.random() - 0.5) * 2 * tier.bearingErr; // radians of aim noise
    const elevation = 38 + Math.random() * 17;
    const elRad = (elevation * Math.PI) / 180;
    const dist = Math.hypot(target.x - cpu.x, target.z - cpu.z);
    // Range formula for level ground: R = v^2 * sin(2*el) / g
    const vIdeal = Math.sqrt((dist * Physics.GRAVITY) / Math.max(0.3, Math.sin(2 * elRad)));
    let speed = vIdeal * (1 - tier.speedErr + Math.random() * 2 * tier.speedErr);
    if (wind) {
      // Tailwind → extra speed; headwind → less. Scaled by wind fix factor.
      const windAlong = Math.cos(wind.angle - base) * wind.strength;
      speed = Math.max(200, speed - windAlong * tier.windFix);
    }
    return { bearing: base + err, elevation, speed };
  },
};