// personalities.js — who each CPU tank is: a targeting personality and a
// skill tier. Both are rolled randomly and independently for every CPU at
// game start, so a 5-CPU free-for-all gets a genuinely mixed cast.

// Skill tiers scale the AI's aim noise, velocity error, and wind
// compensation. Soldier matches the historic (default) CPU accuracy.
export const INTEL = {
  rookie: { label: 'Rookie', bearingErr: 0.15, speedErr: 0.35, windFix: 0.3 },
  soldier: { label: 'Soldier', bearingErr: 0.06, speedErr: 0.18, windFix: 0.8 },
};

function nearestFoe(foes) {
  let best = foes[0];
  let bd = Infinity;
  for (const t of foes) {
    const d = Math.hypot(t.x - best.x, t.z - best.z);
    if (d < bd) {
      bd = d;
      best = t;
    }
  }
  return best;
}

function weakestFoe(foes) {
  let best = foes[0];
  for (const t of foes) {
    if (t.hp < best.hp) best = t;
  }
  return best;
}

function randomFoe(foes) {
  return foes[(Math.random() * foes.length) | 0];
}

// Each personality picks from the list of living foes (shooter excluded).
// `shooter` and `S` are provided for memory-based strategies.
export const PERSONALITIES = [
  {
    key: 'hunter',
    label: 'Hunter',
    pick(foes) {
      return nearestFoe(foes);
    },
  },
  {
    key: 'opportunist',
    label: 'Opportunist',
    pick(foes) {
      return weakestFoe(foes);
    },
  },
  {
    key: 'avenger',
    label: 'Avenger',
    pick(foes, shooter, S) {
      // Retaliate against the foe who most recently damaged them; hunt the
      // nearest stranger when nobody has taken a potshot yet.
      const log = S.attacks.get(shooter) || [];
      for (let i = log.length - 1; i >= 0; i--) {
        if (foes.includes(log[i].from)) return log[i].from;
      }
      return nearestFoe(foes);
    },
  },
  {
    key: 'berserker',
    label: 'Berserker',
    pick(foes) {
      return randomFoe(foes);
    },
  },
];

export function rollPersonality() {
  return PERSONALITIES[(Math.random() * PERSONALITIES.length) | 0];
}

export function rollIntel() {
  return Math.random() < 0.5 ? INTEL.rookie : INTEL.soldier;
}