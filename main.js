// main.js — game state machine, input, turn flow (3D edition)

import { Scene3D } from './render.js';
import { Physics } from './physics.js';
import { AI } from './ai.js';
import { AudioEngine } from './audio.js';
import { burst } from './confetti.js';
import { rollPersonality, rollIntel } from './personalities.js';
import { makeTerrain } from './terrain.js';

const canvas = document.getElementById('game');
const stage = document.getElementById('stage');
const scene3d = new Scene3D(canvas);
const audio = new AudioEngine();

// Splash screen: the first thing on page load, over the live battlefield.
// Dismissing it fades away to reveal the field with a single floating
// Battle Options button; the click doubles as the user gesture that
// unlocks the audio context.
const splashOverlay = document.getElementById('splash-overlay');
const openOptionsBtn = document.getElementById('open-options');
// The in-game UI (HUD, aiming controls, and the floating name/health card)
// stays hidden until an actual battle begins: body.in-game is toggled in
// startGame(), showModeSelect(), and exitToTitle(), and the card is hidden by
// every rebuildField() preview and revealed only by startGame(). The title
// screen and the menu screens therefore show nothing but the battlefield.
function setCardsVisible(visible) {
  for (const entry of scene3d.tankMeshes.values()) {
    entry.card.sprite.visible = visible;
  }
}
function dismissSplash() {
  audio.unlock();
  splashOverlay.classList.add('dismissed');
  openOptionsBtn.classList.remove('hidden');
}
document.getElementById('splash-enter').addEventListener('click', dismissSplash);
openOptionsBtn.addEventListener('click', () => {
  openOptionsBtn.classList.add('hidden');
  showModeSelect();
});

// Exit button: raises the confirmation overlay; backing out just hides it.
const exitBtn = document.getElementById('exit');
const exitConfirm = document.getElementById('exit-confirm');
exitBtn.addEventListener('click', () => {
  exitConfirm.classList.remove('hidden');
});
document.getElementById('exit-no').addEventListener('click', () => {
  exitConfirm.classList.add('hidden');
});
document.getElementById('exit-yes').addEventListener('click', () => {
  exitConfirm.classList.add('hidden');
  exitToTitle();
});

const statusEl = document.getElementById('status');
const overlay = document.getElementById('overlay');
const modeOverlay = document.getElementById('mode-overlay');
const overlayText = document.getElementById('overlay-text');
const cpuSide = document.getElementById('cpus');
const youSide = document.getElementById('you-side');
// Key-legend pieces: the bottom-left panel morphs between the shared legend
// and Player 1's in 2-human continuous mode; the bottom-right panel is
// Player 2's; the aim readouts track each player's live values there.
const legendTitleP1 = document.getElementById('legend-title-p1');
const legendClusterArrows = document.getElementById('legend-cluster-arrows');
const legendEnterRow = document.getElementById('legend-enter-row');
const keyLegendP2 = document.getElementById('key-legend-p2');
const aimReadoutP1 = document.getElementById('aim-readout-p1');
const aimReadoutP2 = document.getElementById('aim-readout-p2');
const hpEls = {
  // tank → its HP-bar fill element, across whichever panels are showing
  fill: new Map(),
};
const directionInput = document.getElementById('direction');
const directionVal = document.getElementById('dir-val');
const angleInput = document.getElementById('angle');
const angleVal = document.getElementById('angle-val');
const velInput = document.getElementById('velocity');
const velVal = document.getElementById('vel-val');
const fireBtn = document.getElementById('fire');
const restartBtn = document.getElementById('restart');
const rematchBtn = document.getElementById('rematch');

const TANK_RADIUS = 34;
// Distinct turret colors for CPU 1..8 so players can tell them apart. The
// 8th seat is demo-only (the total-8 cap hides it whenever humans are in
// the field), so yellow never collides with a human color in play.
const CPU_COLORS = [
  0xf56565, // red
  0xfb923c, // orange
  0xa78bfa, // purple
  0x60a5fa, // blue
  0xf472b6, // pink
  0xa3e635, // lime
  0x22d3ee, // cyan
  0xfacc15, // yellow
];
// Distinct turret colors for hot-seat human players 1..4. Player 1 keeps the
// classic teal so the "YOU" bar and tank always match; the rest are hues the
// CPU palette does not use.
const HUMAN_COLORS = [
  0x2dd4bf, // teal — Player 1 ("YOU")
  0xfbbf24, // amber
  0x34d399, // emerald
  0xf1f5f9, // white
];
// Human-player ceiling per mode: Turn-Based seats up to 4, Continuous up to 2,
// Demo seats none (a pure CPU spectator battle).
const MAX_HUMANS = { turn: 4, continuous: 2, demo: 0 };
// Total combatants (humans + CPUs) never exceeds 8: the CPU picker hides
// options that would break the cap (e.g. 7 CPUs with 2 humans).
const MAX_TOTAL_PLAYERS = 8;

// Teams (Battle Options → Teams): when on, the roster splits into two
// teams that cannot damage each other and fight to wipe the other side out.
//   off    — free-for-all (the classic behavior)
//   random — the roster is shuffled and split evenly into the two teams
//   sides  — all humans are Team 1, all CPUs are Team 2
// Team bodies are tinted with the team color; turrets and HUD accents keep
// each tank's individual seat color, but the card's HP bar follows the team.
const TEAM_COLORS = [0x2dd4bf, 0xf87171]; // teal vs red hulls
const TEAM_NAMES = ['TEAM 1', 'TEAM 2'];
function teamsOn() {
  return S.teamsMode !== 'off';
}
// True when `a` and `b` may fire at each other: free-for-all when teams are
// off, enemy-team-only when teams are on.
function isFoe(a, b) {
  return !teamsOn() || a.team !== b.team;
}

// Map size presets (linear scale): medium is 50% bigger than small, large
// 50% bigger than medium. Tanks, gravity, projectile speeds, splash radii,
// and terrain hill sizes stay fixed — only the battlefield extent grows.
const MAP_SCALES = { small: 1, medium: 1.5, large: 2.25 };

const S = {
  // menu | playerAim | inFlight | cpuTurn (turn mode) | continuous (continuous mode) | gameOver
  phase: 'menu',
  mode: null, // 'turn' | 'continuous'
  humanCount: 1, // selected on the mode screen: 1–4 (1–2 in continuous)
  cpuCount: 3, // selected on the mode screen, 0–8 — capped so humans + CPUs
               // never exceed 8 (demo fields up to 8; 0 allowed with 2+ humans)
  teamsMode: 'off', // picked on the mode screen: off | random | sides
  teamSplit: null, // random bearing of the team split line through the
                   // origin (teams on only); each team spawns on its side
  autoFire: false, // picked on the mode screen: humans pull their own trigger
                   // (off) or the tank fires automatically with its current
                   // aim whenever the load rules allow (on). Continuous mode
                   // only — the row hides in turn-based, and demo fields no
                   // humans anyway
  reloadMode: 'landing', // picked on the mode screen: 'landing' — one shell
                         // at a time, the next waits for it to land (the
                         // classic rule) — or a fixed load delay in seconds
                         // ('2' / '5'): after that long the next shell may
                         // leave even while the previous one still flies.
                         // Continuous-mode rule — the row hides in turn-based,
                         // and with auto-fire off only 'landing' exists (the
                         // delay cadence is an auto-fire feature)
  player: { x: 0, z: 0, hp: 100, facing: 0, name: 'You' }, // alias for humans[0]
  humans: [], // hot-seat keyboard players; humans[0] is "You"
  cpus: [], // free-for-all: each CPU picks its own target
  turnTank: null, // whose turn it is in turn mode (a tank from the roster)
  // Live shells, shooter → array of in-flight shots. Landing mode keeps one
  // shell per shooter at a time; delay mode lets several fly at once (the
  // load delay, not the landing, gates the next shot).
  shots: new Map(),
  // Damage memory: victim tank → [{ from, dmg, t }], feeds the Avenger
  // personality's retaliation targeting. Reset each game.
  attacks: new Map(),
  wind: null, // { angle, strength } — strength kept hidden from the player
  terrainType: 'hills', // picked on the mode screen: flat | hills | mountains | peaks
  mapSize: 'small', // picked on the mode screen: small | medium | large
  placement: 'perimeter', // picked on the mode screen: perimeter | random | scatter
  windMode: 'shifting', // picked on the mode screen: none | steady | shifting
  gameMode: 'continuous', // picked on the mode screen: turn | continuous | demo
  heightFn: makeTerrain('hills'), // terrain height sampler, rebuilt each game
};

// Full combatant roster: humans first (Player 1 leading), then the CPUs.
function roster() {
  return [...S.humans, ...S.cpus];
}

// New wind on every fresh game. mode: 'none' (dead calm — strength 0, the
// flag hangs limp), 'steady' (fixed bearing, strength 25–80), or 'shifting'
// (a gusting wind whose bearing and strength drift toward fresh random
// targets every few seconds). Strength stays hidden from the player.
function newWind(mode) {
  const base = {
    angle: Math.random() * Math.PI * 2,
    strength: mode === 'none' ? 0 : 25 + Math.random() * 55,
    variable: mode === 'shifting',
    gustT: 0,
    targetAngle: 0,
    targetStrength: 0,
  };
  S.wind = base;
}

// Advance variable (shifting) wind: smooth ease toward gust targets that
// are re-rolled every 2.5–5.5 s. Direction eases along the shortest arc.
function updateWind(dt) {
  const w = S.wind;
  if (!w || !w.variable) return;
  w.gustT -= dt;
  if (w.gustT <= 0) {
    w.gustT = 2.5 + Math.random() * 3;
    w.targetAngle =
      w.angle + (Math.random() - 0.5) * 2.6; // up to ~150° per gust
    w.targetStrength = 25 + Math.random() * 55;
  }
  const TWO_PI = Math.PI * 2;
  let dA = ((w.targetAngle - w.angle) % TWO_PI + TWO_PI) % TWO_PI;
  if (dA > Math.PI) dA -= TWO_PI;
  const k = 1 - Math.exp(-dt * 1.1);
  w.angle += dA * k;
  w.strength += (w.targetStrength - w.strength) * k;
  if (w.angle > Math.PI) w.angle -= TWO_PI;
  if (w.angle < -Math.PI) w.angle += TWO_PI;
}

// Split the roster into the two teams per the Teams setting. Runs before
// placement so Perimeter can seat each team in its own arc. 'sides' is only
// kept when both humans and CPUs are present (clampPickers falls back to
// 'random' otherwise), so neither team can be empty.
function assignTeams() {
  const tanks = roster();
  for (const t of tanks) t.team = null;
  if (!teamsOn()) return;
  if (S.teamsMode === 'sides') {
    for (const h of S.humans) h.team = 0;
    for (const c of S.cpus) c.team = 1;
    return;
  }
  // Random: shuffle the roster, then deal it out — Team 1 takes the extra
  // seat when the roster is odd.
  const order = [...tanks];
  for (let i = order.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [order[i], order[j]] = [order[j], order[i]];
  }
  const half = Math.ceil(order.length / 2);
  order.forEach((t, i) => {
    t.team = i < half ? 0 : 1;
  });
}

// Drop the tanks onto the field for the chosen placement pattern, each
// already aimed at the field centre. Works for any roster size (humans +
// CPUs) and any map size:
//   perimeter — evenly spaced around one circle (the classic layout); with
//               teams on, each team seats in its own half-circle arc,
//               opposite the other team
//   random    — area-uniform random points, possibly clumpy
//   scatter   — random points that keep a minimum spacing between tanks
// With teams on, every pattern keeps a team on one half of the map: a split
// line through the origin at bearing S.teamSplit divides the field, team 1
// owns the half the normal points away from, team 0 the half it points into.
// The bearing is re-drawn on every field build.
function placeTanks() {
  const tanks = roster();
  const s = MAP_SCALES[S.mapSize];
  S.teamSplit = teamsOn() ? Math.random() * Math.PI * 2 : null;
  if (S.placement === 'perimeter') {
    const R = (520 + Math.random() * 120) * s; // 520–640 units, scaled
    // With teams on, the arc start is offset by half a quarter-turn so the
    // two half-circle arcs sit exactly on opposite sides of the split line:
    // each arc spans (split − π/2, split + π/2) around its own side, and the
    // seats always land strictly inside the arc, never on the line itself.
    const a =
      S.teamSplit === null
        ? Math.random() * Math.PI * 2
        : S.teamSplit - Math.PI / 2;
    if (teamsOn()) {
      for (const team of [0, 1]) {
        const members = tanks.filter((t) => t.team === team);
        const base = a + team * Math.PI; // each team owns a half-circle
        members.forEach((t, i) => {
          const ang = base + ((i + 0.5) * Math.PI) / members.length;
          seatTank(t, Math.cos(ang) * R, Math.sin(ang) * R);
        });
      }
      return;
    }
    const n = tanks.length;
    for (let i = 0; i < n; i++) {
      const ang = a + (i * Math.PI * 2) / n;
      seatTank(tanks[i], Math.cos(ang) * R, Math.sin(ang) * R);
    }
    return;
  }
  // Random / scatter: uniform points inside a disc (r = R·√u keeps the
  // density area-uniform rather than crowding the centre). With teams on,
  // each tank samples only its own half-disc: a half of the bearing range
  // (π wide) centred on the split normal, so every candidate already lands
  // on the tank's side of the split line.
  const Rmax = 640 * s;
  const minGap = S.placement === 'scatter' ? 260 * s : 0;
  const placed = [];
  for (const t of tanks) {
    let spot = null;
    let bestSpot = null;
    let bestGap = -1;
    for (let attempt = 0; attempt < 300; attempt++) {
      const th =
        S.teamSplit === null
          ? Math.random() * Math.PI * 2
          : S.teamSplit +
            (t.team === 1 ? Math.PI : 0) +
            (Math.random() - 0.5) * Math.PI;
      const r = Rmax * Math.sqrt(Math.random());
      const x = Math.cos(th) * r;
      const z = Math.sin(th) * r;
      let gap = Infinity;
      for (const p of placed) {
        gap = Math.min(gap, Math.hypot(x - p.x, z - p.z));
      }
      if (gap >= minGap) {
        spot = { x, z };
        break;
      }
      // Scatter: remember the roomiest candidate in case attempts run out.
      if (gap > bestGap) {
        bestGap = gap;
        bestSpot = { x, z };
      }
    }
    const chosen = spot || bestSpot;
    placed.push(chosen);
    seatTank(t, chosen.x, chosen.z);
  }
}

// Put one tank at (x, z), facing the field centre, with its aim state
// seeded from the placement facing.
function seatTank(t, x, z) {
  t.x = x;
  t.z = z;
  t.facing = Math.atan2(-z, -x);
  t.aim = {
    dir: Math.round(((t.facing * 180) / Math.PI + 360) % 360),
    elev: 45,
    vel: 700,
  };
}

// In the modes where the sliders are on screen (turn mode, or continuous with
// a single human), they drive this tank: the human whose turn it is in turn
// mode, otherwise Player 1.
function sliderTank() {
  if (S.mode === 'turn' && S.turnTank && S.turnTank.isHuman) return S.turnTank;
  return S.humans[0];
}

// Sliders are only in play when humans are actually on screen: not in
// 2-human continuous mode (keyboard-only), and never in demo (no humans).
function slidersInPlay() {
  return (
    S.humans.length > 0 && !(S.mode === 'continuous' && S.humans.length === 2)
  );
}

// CSS gradient matching a tank color (brightened second stop so the bars
// keep the subtle two-tone look of the HUD).
function tankGradient(hex) {
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  const lift = (v) => Math.round(v + (255 - v) * 0.35);
  return `linear-gradient(90deg, rgb(${r}, ${g}, ${b}), rgb(${lift(r)}, ${lift(g)}, ${lift(b)}))`;
}

// Rebuild the HUD. Teams off: the classic two panels — humans left (Player 1
// first), CPUs right. Teams on: one panel per team under a team header, rows
// tinted with the team color. Each row keeps a reference to its tank so the
// turn glow can find it wherever it lives. CPU personality labels are only
// revealed once a game actually starts (`reveal`), so the mode screen stays
// a mystery.
function fighterLabel(t, reveal) {
  if (t.isHuman) {
    return t === S.humans[0]
      ? S.humans.length > 1
        ? 'PLAYER 1'
        : 'YOU'
      : t.name;
  }
  return reveal ? `${t.name} \u00B7 ${t.personality.label}` : t.name;
}

function addFighterRow(panel, t, barHex, reveal) {
  const row = document.createElement('div');
  row.className = 'fighter';
  row.__tank = t;
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = fighterLabel(t, reveal);
  const bar = document.createElement('div');
  bar.className = 'hpbar';
  const fill = document.createElement('div');
  fill.className = 'hpfill';
  fill.style.background = tankGradient(barHex);
  bar.appendChild(fill);
  row.append(name, bar);
  panel.appendChild(row);
  hpEls.fill.set(t, fill);
}

function teamCss(hex) {
  return '#' + hex.toString(16).padStart(6, '0');
}

function buildHud(reveal) {
  hpEls.fill = new Map();
  youSide.textContent = '';
  cpuSide.textContent = '';
  if (!teamsOn()) {
    S.humans.forEach((t) => addFighterRow(youSide, t, t.colorHex, reveal));
    S.cpus.forEach((t) => addFighterRow(cpuSide, t, t.colorHex, reveal));
    return;
  }
  [youSide, cpuSide].forEach((panel, team) => {
    const header = document.createElement('div');
    header.className = 'team-header';
    header.textContent = TEAM_NAMES[team];
    header.style.color = teamCss(TEAM_COLORS[team]);
    panel.appendChild(header);
    for (const t of roster()) {
      if (t.team === team) addFighterRow(panel, t, TEAM_COLORS[team], reveal);
    }
  });
}

// Spawn a fresh set of human (hot-seat) tanks for a game. They carry per-tank
// aim state instead of personalities/intel — humans aim themselves.
function makeHumans(n) {
  S.humans = [];
  for (let i = 0; i < n; i++) {
    const h = {
      x: 0,
      z: 0,
      hp: 100,
      facing: 0,
      isHuman: true,
      colorHex: HUMAN_COLORS[i % HUMAN_COLORS.length],
      name: n === 1 ? 'You' : `PLAYER ${i + 1}`,
      aim: { dir: 315, elev: 45, vel: 700 },
      // In-world aim indicator state (see updateAimLabels): cardHeat is the
      // name/HP card's opacity (ducks out instantly while aiming) and cardIdle
      // counts seconds since the player stopped driving it, gating the card's
      // fade back in; each channel has a heat (0..1) plus a grace timer that
      // keeps the cue lit briefly after its key lifts. _driven / _dirHeld /
      // _elevHeld / _powerHeld are set per frame by applyHeldKeys.
      cardHeat: 1,
      cardIdle: 0,
      arrowHeat: 0,
      arrowHold: 0,
      arcHeat: 0,
      arcHold: 0,
      powerHeat: 0,
      powerHold: 0,
      _driven: false,
      _dirHeld: false,
      _elevHeld: false,
      _powerHeld: false,
    };
    S.humans.push(h);
  }
  S.player = S.humans[0];
}

// Spawn a fresh set of CPU tank objects for a game, each with a randomly
// rolled personality and intel tier.
function makeCpus(n) {
  S.cpus = [];
  for (let i = 0; i < n; i++) {
    S.cpus.push({
      x: 0,
      z: 0,
      hp: 100,
      facing: 0,
      colorHex: CPU_COLORS[i % CPU_COLORS.length],
      personality: rollPersonality(),
      intel: rollIntel(),
      name: n === 1 ? 'CPU' : `CPU ${i + 1}`,
    });
  }
}

// Initial field behind the Battle Options overlay: matches the on-screen
// defaults (continuous, shifting wind, 3 CPUs, gentle hills). The wind
// exists from the start so the flagpole reacts to the wind picker live.
newWind(S.windMode);
rebuildField(false);
syncSliders();
clampPickers();

function setStatus(txt) {
  statusEl.textContent = txt;
}

function updateHUD() {
  for (const t of roster()) {
    const fill = hpEls.fill.get(t);
    if (fill) fill.style.width = Math.max(0, t.hp) + '%';
    scene3d.refreshCard(t);
  }
}

// In turn mode, mark whose turn it is with a glow on the HUD: the acting
// tank's row in its own panel (humans on the left, CPUs on the right). Every
// other phase (in flight, continuous, menu, game over) shows no highlight.
function updateTurnHighlight() {
  const inTurn = S.mode === 'turn';
  const aiming = S.phase === 'playerAim' || S.phase === 'cpuTurn';
  for (const panel of [youSide, cpuSide]) {
    panel.querySelectorAll('.fighter').forEach((row) => {
      row.classList.toggle(
        'active-turn',
        inTurn && aiming && row.__tank === S.turnTank
      );
    });
  }
}

// Aim setters: single source of truth shared by the sliders, the keyboard,
// and turn hand-over. Each keeps the target tank's aim state, its 3D turret,
// and — while the sliders are on screen — the slider DOM and readouts in step.
function setTankDirection(tank, deg) {
  deg = ((deg % 360) + 360) % 360;
  tank.aim.dir = deg;
  tank.facing = (deg * Math.PI) / 180;
  scene3d.setTankTransform(tank);
  if (tank === sliderTank() && slidersInPlay()) {
    directionInput.value = String(deg);
    directionVal.textContent = deg + '\u00B0';
  }
  updateAimReadouts();
}

function setTankElevation(tank, deg) {
  tank.aim.elev = deg;
  // Live-preview the barrel pitch as the value moves.
  scene3d.setTankElevation(tank, deg);
  if (tank === sliderTank() && slidersInPlay()) {
    angleInput.value = String(deg);
    angleVal.textContent = deg + '\u00B0';
  }
  updateAimReadouts();
}

function setTankVelocity(tank, v) {
  tank.aim.vel = v;
  if (tank === sliderTank() && slidersInPlay()) {
    velInput.value = String(v);
    velVal.textContent = String(v);
  }
  updateAimReadouts();
}

// Keep all three sliders in step with the tank they currently drive.
function syncSliders() {
  const t = sliderTank();
  if (!t || !slidersInPlay()) return;
  directionInput.value = String(t.aim.dir);
  directionVal.textContent = t.aim.dir + '\u00B0';
  angleInput.value = String(t.aim.elev);
  angleVal.textContent = t.aim.elev + '\u00B0';
  velInput.value = String(t.aim.vel);
  velVal.textContent = String(t.aim.vel);
}

// Legend layout: in 2-human continuous mode the bottom-left panel becomes
// Player 1's (WASD + R/F + Space; the arrows and the Enter row hide, since
// Enter is Player 2's fire key) and the mirrored bottom-right panel shows
// Player 2's keys. Every other mode keeps the shared legend and hides the
// Player 2 panel.
function updateKeyLegends() {
  const two = twoHumanContinuous();
  legendTitleP1.textContent = two ? 'Player 1' : 'Keys';
  legendClusterArrows.classList.toggle('hidden', two);
  legendEnterRow.classList.toggle('hidden', two);
  keyLegendP2.classList.toggle('hidden', !two);
}

// Live aim readouts under each legend panel, only meaningful in 2-human
// continuous mode where neither player has sliders.
function updateAimReadouts() {
  if (!twoHumanContinuous() || S.humans.length < 2) return;
  const [p1, p2] = S.humans;
  const fmt = (t) =>
    `${t.aim.dir}\u00B0 \u00B7 ${t.aim.elev}\u00B0 \u00B7 ${t.aim.vel}`;
  aimReadoutP1.textContent = fmt(p1);
  aimReadoutP2.textContent = fmt(p2);
}

// In-world aim indicator state. Each graphical cue — the ground arrow, the
// elevation arc, and the power bar — carries its own numeric value printed
// beside it, and each fades on its own channel so only the value being adjusted
// is highlighted. While a key is held the cue rises to full; once the key lifts
// it stays lit for AIM_HOLD seconds (a short grace period so the final number
// is readable), then fades out. The name/HP card ducks out the INSTANT any of
// the three values starts changing, and once the player stops it waits
// CARD_RETURN_DELAY seconds before fading back in. applyHeldKeys sets the
// `_driven` / `_dirHeld` / `_elevHeld` / `_powerHeld` flags each frame.
const AIM_LABEL_RISE = 1 / 0.15; // heat gained per second while a key is held
const AIM_LABEL_FALL = 1 / 0.6;  // heat lost per second once the grace expires
const AIM_HOLD = 0.45;           // seconds a cue stays lit after its key lifts
const CARD_RETURN_DELAY = 0.8;   // idle seconds before the card starts fading in

// Advance one indicator's heat toward its target; returns [heat, holdTimer].
function stepHeat(heat, hold, active, dt) {
  if (active) return [Math.min(1, heat + AIM_LABEL_RISE * dt), AIM_HOLD];
  if (hold > 0) return [heat, Math.max(0, hold - dt)]; // grace: stay lit
  return [Math.max(0, heat - AIM_LABEL_FALL * dt), 0]; // then fade out
}

function updateAimLabels(dt) {
  for (const h of S.humans) {
    if (h.hp <= 0) {
      h.arrowHeat = 0;
      h.arcHeat = 0;
      h.powerHeat = 0;
      continue;
    }
    // Name/HP card: ducks out instantly while any value is being changed; once
    // idle it waits CARD_RETURN_DELAY seconds, then fades back in.
    if (h._driven) {
      h.cardHeat = 0;
      h.cardIdle = 0;
    } else if (h.cardHeat >= 1) {
      h.cardIdle = 0;
    } else {
      h.cardIdle += dt;
      if (h.cardIdle >= CARD_RETURN_DELAY) {
        h.cardHeat = Math.min(1, h.cardHeat + AIM_LABEL_RISE * dt);
      }
    }
    scene3d.setCardOpacity(h, h.cardHeat);
    // Ground aim arrow + direction number: only while turning the turret.
    const arrow = stepHeat(h.arrowHeat, h.arrowHold, h._dirHeld, dt);
    h.arrowHeat = arrow[0];
    h.arrowHold = arrow[1];
    scene3d.setAimArrow(h, h.arrowHeat, h.aim.dir);
    // Elevation arc + angle number: only while pitching the barrel.
    const arc = stepHeat(h.arcHeat, h.arcHold, h._elevHeld, dt);
    h.arcHeat = arc[0];
    h.arcHold = arc[1];
    scene3d.setAimArc(h, h.arcHeat, h.aim.elev);
    // Power bar + velocity number: only while changing velocity.
    const power = stepHeat(h.powerHeat, h.powerHold, h._powerHeld, dt);
    h.powerHeat = power[0];
    h.powerHold = power[1];
    scene3d.setPowerBar(h, h.powerHeat, h.aim.vel);
  }
}

// Direction slider: yaw the driven tank's turret live, 0–359° in world
// (x, z) convention to match the bearing used at launch time.
directionInput.addEventListener('input', () => setTankDirection(sliderTank(), +directionInput.value));
angleInput.addEventListener('input', () => setTankElevation(sliderTank(), +angleInput.value));
velInput.addEventListener('input', () => setTankVelocity(sliderTank(), +velInput.value));

// Load-delay modes (Battle Options → Reload → 2 seconds / 5 seconds): after
// a shot leaves the barrel, the next one is ready exactly that many seconds
// later — whether or not the first shell has landed yet. Landing mode (the
// default) keeps the classic rule: one shell at a time, the next waits for
// it to land. Two moot cases, both enforced here and hidden in the picker
// (clampPickers): turn-based always runs the landing rule (one shell per
// turn, handed over when it lands), and with auto-fire off the reload is
// always 'on landing' — the fixed cadence is an auto-fire feature.
function loadDelayMs() {
  if (S.mode === 'turn') return 0;
  if (!S.autoFire) return 0;
  return S.reloadMode === 'landing' ? 0 : +S.reloadMode * 1000;
}

// Is the shooter allowed to put another shell in the air right now? Landing
// mode: its current shell must have landed, and — for a manual human in
// continuous mode — the think beat armed when the shell resolved must have
// elapsed. Load-delay mode: the delay armed when its last shot fired must
// have elapsed (shells may overlap).
function canFireNow(tank) {
  if (loadDelayMs() > 0) return performance.now() >= (tank.nextFireAt || 0);
  if (S.shots.has(tank)) return false;
  return performance.now() >= (tank.nextFire || 0);
}

// Fire a human's tank, if a shot is allowed right now: the load rules above,
// and in turn mode only the tank whose turn it is may fire.
function humanFire(tank) {
  if (!tank || tank.hp <= 0 || !canFireNow(tank)) return;
  if (S.mode === 'turn') {
    if (S.phase !== 'playerAim' || tank !== S.turnTank) return;
  } else if (S.phase !== 'continuous') {
    return;
  }
  const a = tank.aim;
  fire(tank, (a.dir * Math.PI) / 180, a.elev, a.vel);
}

// Space / FIRE button: fire Player 1 in continuous mode, or whoever's turn
// it is in turn mode.
function playerFire() {
  humanFire(S.mode === 'turn' ? S.turnTank : S.humans[0]);
}

fireBtn.addEventListener('click', playerFire);

// Auto-fire (Battle Options → Auto-fire → On): human tanks pull their own
// trigger with their current aim whenever the load rules allow it — in
// continuous mode (and the CPU-only demo, which runs on the same machinery),
// firing the moment the shooter is ready. Turn mode never auto-fires: shots
// there belong to turns, and the row hides there (clampPickers). Manual
// FIRE/Space still work — they go through the same canFireNow gate.
function updateAutoFire() {
  if (!S.autoFire || S.humans.length === 0) return;
  if (S.phase !== 'continuous') return;
  for (const h of S.humans) {
    if (h.hp > 0 && canFireNow(h)) humanFire(h);
  }
}

// The FIRE button mirrors the load rules: enabled only while a slider-driven
// human is actually allowed to fire — aiming (their turn, or the continuous
// phase), alive, and past the load gate (shell landed, or delay elapsed).
function updateFireButton() {
  if (!slidersInPlay()) return;
  const t = sliderTank();
  const aiming = S.phase === 'playerAim' || S.phase === 'continuous';
  fireBtn.disabled = !(aiming && t && t.hp > 0 && canFireNow(t));
}

// --- keyboard controls ---
// Hold ← → (or A/D) to swing the turret, ↑ ↓ (or W/S) to raise/lower the
// barrel, R / F (or - / +) to change velocity; held keys are applied
// continuously in the main loop. Space fires. Enter activates the primary
// button of whichever screen is up (splash, Battle Options gateway, Start
// Battle, Rematch); Escape backs out of the exit confirmation. A focused
// slider keeps its native arrow-key behaviour, so those keys are never
// doubled.
//
// Turn-based: aiming (and power) stay live between turns — while a shell is
// in flight or the CPU is taking its turn — so you can pre-set the aim your
// tank will use when the salvo comes back around. Firing still waits for
// your turn.
//
// In 2-human continuous mode the clusters split between the players and the
// sliders leave the picture: Player 1 holds WASD + R/F (or -/+) and fires
// with Space; Player 2 holds the arrows + ; (raise) and / (lower) and fires
// with Enter.
const heldKeys = new Set();
const DIRECTION_SPEED = 70; // degrees per second
const ELEVATION_SPEED = 35; // degrees per second
const VELOCITY_SPEED = 300; // velocity units per second
const AIM_KEYS = {
  ArrowLeft: 'arrow-left', a: 'wasd-left', A: 'wasd-left',
  ArrowRight: 'arrow-right', d: 'wasd-right', D: 'wasd-right',
  ArrowUp: 'arrow-up', w: 'wasd-up', W: 'wasd-up',
  ArrowDown: 'arrow-down', s: 'wasd-down', S: 'wasd-down',
  '-': 'minus', _: 'minus',
  '=': 'plus', '+': 'plus',
  r: 'plus', R: 'plus',      // R raises power
  f: 'minus', F: 'minus',    // F lowers power
  ';': 'p2-plus',            // Player 2 power (2-human continuous only)
  '/': 'p2-minus',
};

// True while a 2-human continuous battle is being played keyboard-only.
function twoHumanContinuous() {
  return S.mode === 'continuous' && S.humans.length === 2;
}

window.addEventListener('keydown', (e) => {
  // Enter fires Player 2 during a 2-human continuous battle...
  if (e.key === 'Enter' && twoHumanContinuous() && S.phase === 'continuous') {
    humanFire(S.humans[1]);
    return;
  }
  // Enter activates the current screen's primary button — but if a button
  // already has focus the browser fires it natively, so don't double-press.
  if (e.key === 'Enter') {
    if (document.activeElement && document.activeElement.tagName === 'BUTTON') return;
    if (!splashOverlay.classList.contains('dismissed')) dismissSplash();
    else if (!openOptionsBtn.classList.contains('hidden')) openOptionsBtn.click();
    else if (!modeOverlay.classList.contains('hidden')) startGame(S.gameMode);
    else if (!overlay.classList.contains('hidden')) rematchBtn.click();
    return;
  }
  if (e.key === 'Escape') {
    exitConfirm.classList.add('hidden');
    return;
  }
  if (e.key === ' ') {
    e.preventDefault(); // no page scroll, no focused-button activation
    playerFire();
    return;
  }
  // A focused slider adjusts itself with the arrow keys — leave it alone.
  if (e.target instanceof HTMLInputElement && e.target.type === 'range') return;
  const action = AIM_KEYS[e.key];
  if (action) {
    e.preventDefault();
    heldKeys.add(action);
  }
});

window.addEventListener('keyup', (e) => {
  const action = AIM_KEYS[e.key];
  if (action) heldKeys.delete(action);
});

// A window blur (e.g. alt-tab) can swallow the keyup — drop all held keys.
window.addEventListener('blur', () => heldKeys.clear());

// Key aiming, applied once per frame while a battle is live. In turn mode
// aiming stays live between turns too — while the shooter's shell is in
// flight ('inFlight') or the CPU is taking its turn ('cpuTurn') — so a
// player can pre-set the aim their tank will use when the salvo comes back
// around. Continuous mode keeps its single always-aiming phase.
function applyHeldKeys(dt) {
  if (heldKeys.size === 0) return;
  const turnAiming =
    S.mode === 'turn' &&
    (S.phase === 'playerAim' || S.phase === 'inFlight' || S.phase === 'cpuTurn');
  if (!turnAiming && S.phase !== 'continuous') return;
  const two = twoHumanContinuous();

  const applyAim = (tank, has) => {
    if (has('left') || has('right')) {
      tank._driven = true;
      tank._dirHeld = true;
      let deg = tank.aim.dir;
      if (has('left')) deg -= DIRECTION_SPEED * dt;
      if (has('right')) deg += DIRECTION_SPEED * dt;
      setTankDirection(tank, Math.round(deg));
    }
    if (has('up') || has('down')) {
      tank._driven = true;
      tank._elevHeld = true;
      let deg = tank.aim.elev;
      if (has('up')) deg += ELEVATION_SPEED * dt;
      if (has('down')) deg -= ELEVATION_SPEED * dt;
      setTankElevation(tank, Math.round(Math.max(5, Math.min(85, deg))));
    }
  };
  const applyPower = (tank, has) => {
    if (has('plus') || has('minus')) {
      tank._driven = true;
      tank._powerHeld = true;
      let v = tank.aim.vel;
      if (has('minus')) v -= VELOCITY_SPEED * dt;
      if (has('plus')) v += VELOCITY_SPEED * dt;
      setTankVelocity(tank, Math.round(Math.max(200, Math.min(1000, v))));
    }
  };

  if (two) {
    // Player 1: WASD + R/F (-/+). Player 2: arrows + / and ;.
    const p1 = S.humans[0];
    const p2 = S.humans[1];
    if (p1.hp > 0) {
      applyAim(p1, (k) =>
        heldKeys.has(k) ||
        heldKeys.has('wasd-' + k)
      );
      applyPower(p1, (k) => heldKeys.has(k));
    }
    if (p2.hp > 0) {
      applyAim(p2, (k) => heldKeys.has('arrow-' + k));
      applyPower(p2, (k) => heldKeys.has('p2-' + k));
    }
  } else {
    // Single control set drives the tank the sliders point at.
    const t = sliderTank();
    if (!t || t.hp <= 0) return;
    applyAim(t, (k) =>
      heldKeys.has(k) || heldKeys.has('wasd-' + k) || heldKeys.has('arrow-' + k)
    );
    applyPower(t, (k) => heldKeys.has(k));
  }
}

restartBtn.addEventListener('click', showModeSelect);

// Rematch: jump straight into a fresh game with the same battle options
// (mode, terrain, CPU count, wind mode). Offered on both end screens.
rematchBtn.addEventListener('click', () => {
  overlay.classList.add('hidden');
  startGame(S.mode);
});

function fire(shooter, bearing, elevation, speed) {
  audio.fire();
  const startY = S.heightFn(shooter.x, shooter.z) + 8;
  const list = S.shots.get(shooter) || [];
  list.push({ proj: Physics.launch(shooter, bearing, elevation, speed, startY) });
  S.shots.set(shooter, list);
  const delay = loadDelayMs();
  if (delay > 0) {
    // Load delay armed: the next shell is ready exactly `delay` after this
    // one left, landing or not.
    shooter.nextFireAt = performance.now() + delay;
  }
  scene3d.setTrace(null, shooter);
  if (S.mode === 'turn' && shooter.isHuman) S.phase = 'inFlight';
  setStatus(
    shooter.isHuman
      ? shooter === S.humans[0]
        ? 'Shot away!'
        : `${shooter.name} fires...`
      : `${shooter.intel.label} ${shooter.personality.label} fires...`
  );
  updateTurnHighlight();
}

function directHit(p, t) {
  const d = Math.hypot(p.pos.x - t.x, p.pos.z - t.z);
  // Height is measured relative to the tank's own ground level, so a shell
  // grazing a hilltop tank still counts even at high absolute altitude.
  const gy = S.heightFn(t.x, t.z);
  return d <= TANK_RADIUS && p.pos.y <= gy + 45;
}

// Free-for-all (teams off): a shell can directly hit any living tank but
// its shooter. Teams on: enemy team only — allies are immune.
function findDirectHit(proj, shooter) {
  for (const t of roster()) {
    if (t === shooter || t.hp <= 0 || !isFoe(shooter, t)) continue;
    if (directHit(proj, t)) return t;
  }
  return null;
}

// Remember that `from` damaged `victim` — the Avenger personality reads this
// log to pick its retaliation target.
function recordAttack(victim, from, dmg) {
  const log = S.attacks.get(victim) || [];
  log.push({ from, dmg, t: performance.now() });
  S.attacks.set(victim, log);
}

// Aim a CPU at its personality-chosen target and orient its turret. Only
// enemies count as foes when teams are on, so no personality ever targets
// (or retaliates against) a teammate.
function cpuAim(cpu) {
  const foes = roster().filter(
    (t) => t !== cpu && t.hp > 0 && isFoe(cpu, t)
  );
  // Defensive fallback: aim at the field centre if no living foe remains.
  const target =
    (foes.length ? cpu.personality.pick(foes, cpu, S) : null) || { x: 0, z: 0 };
  const shot = AI.computeShot(cpu, target, S.wind, cpu.intel);
  cpu.facing = shot.bearing;
  scene3d.setTankTransform(cpu);
  return shot;
}

function allCpusDead() {
  return S.cpus.every((c) => c.hp <= 0);
}

// Battle ends when one side is wiped out. Teams on: the battle ends when one
// TEAM is destroyed — the winning team's label names the end screen when no
// single champion can be named. Otherwise: every human destroyed, or every
// CPU destroyed (a pure-human battle with 0 CPUs ends when one human
// remains). A demo has no humans at all: it ends when one CPU is left
// standing. `winnerTank` names the winning human champion for the end screen
// (null = the human team won, or Player 1). Returns true when the game has
// ended.
function checkGameOver() {
  if (teamsOn()) {
    const alive = roster().filter((t) => t.hp > 0);
    const team0Alive = alive.some((t) => t.team === 0);
    const team1Alive = alive.some((t) => t.team === 1);
    if (team0Alive && team1Alive) return false;
    const winner = team0Alive ? 0 : 1;
    // A human champion to name: a living human on the winning team.
    const champion =
      alive.find((t) => t.isHuman && t.team === winner) || null;
    // "You won" when the winning team contains any human at all (a human
    // seat may already be destroyed — the team still counts as yours).
    const hasHuman = roster().some((t) => t.isHuman && t.team === winner);
    endGame(hasHuman, champion, TEAM_NAMES[winner]);
    return true;
  }
  const humansAlive = S.humans.filter((h) => h.hp > 0);
  if (S.humans.length === 0) {
    // Demo: last CPU standing wins (null if they annihilated each other).
    const alive = S.cpus.filter((c) => c.hp > 0);
    if (alive.length <= 1) {
      endGame(true, alive[0] || null);
      return true;
    }
    return false;
  }
  if (humansAlive.length === 0) {
    endGame(false, null);
    return true;
  }
  if (S.cpus.length === 0) {
    // Human-only battle: last tank standing wins.
    if (humansAlive.length <= 1) {
      endGame(true, humansAlive[0] || null);
      return true;
    }
    return false;
  }
  if (allCpusDead()) {
    endGame(true, humansAlive.length === 1 ? humansAlive[0] : null);
    return true;
  }
  return false;
}

// Destroy a tank for good: cancel any shells it still has in flight (so
// their shells can never be redrawn), throw a burst of debris in the tank's
// color, and drop its mesh and ballistic visuals.
function destroyTank(t) {
  const shots = S.shots.get(t);
  if (shots) {
    for (const s of shots) scene3d.dropShotVisual(s);
    S.shots.delete(t);
  }
  scene3d.explodeTankWreckage(t);
  scene3d.removeTank(t);
}

// One of the shooter's shells has landed (or hit something). Pull it out of
// the flight list, draw its persistent trace, and resolve damage / turn flow.
// A shell that sails off the battlefield edge is culled by physics far from
// any tank: it never truly lands on the field, so it gets no fireball
// floating over the void, no impact boom, and no trace arcing into the dark
// past the map edge — but the shot still resolves (CPU cooldowns restart,
// turns hand over, and the damage scan finds nothing out there anyway).
function finishShot(shooter, shot) {
  const list = S.shots.get(shooter);
  if (list) {
    const i = list.indexOf(shot);
    if (i !== -1) list.splice(i, 1);
    if (!list.length) S.shots.delete(shooter);
  }
  scene3d.dropShotVisual(shot); // the flying shell is spent
  const { proj } = shot;

  // Continuous-style battles (Continuous mode and the CPU-only Demo): in
  // landing mode the CPU's cooldown restarts once its shell has landed, so
  // it "thinks" and fires again a moment later. In delay mode the cooldown
  // was already armed when the shell left the barrel (fire()), so there is
  // nothing to do here.
  if (
    !shooter.isHuman &&
    (S.mode === 'continuous' || S.mode === 'demo') &&
    S.reloadMode === 'landing'
  )
    scheduleCpuFire(shooter);

  // A manual human (auto-fire off) gets the same realistic beat in landing
  // mode: the gunner loads for a short pause after the shell resolves before
  // the next shot is ready — no more firing again the instant it lands.
  // Auto-fire ON keeps pulling the trigger the moment the load rules allow,
  // and delay mode keeps its fixed muzzle cadence (armed in fire()).
  if (
    shooter.isHuman &&
    S.mode === 'continuous' &&
    S.reloadMode === 'landing' &&
    !S.autoFire
  )
    shooter.nextFire = performance.now() + thinkDelayMs();

  // Off the map (past the ground mesh's edge): resolve quietly — no trace,
  // no fireball, no boom.
  const halfMesh = 700 * MAP_SCALES[S.mapSize];
  if (Math.abs(proj.pos.x) > halfMesh || Math.abs(proj.pos.z) > halfMesh) {
    if (S.mode === 'turn') continueTurnAfter(shooter);
    return;
  }

  scene3d.setTrace(proj.points, shooter); // persistent trace of the shot

  const hitTank = findDirectHit(proj, shooter);
  if (hitTank) {
    scene3d.explode(proj.pos.x, proj.pos.z, 4);
    audio.explosion(true);
    recordAttack(hitTank, shooter, 100);
    hitTank.hp = 0;
    updateHUD();
    destroyTank(hitTank);
    if (hitTank.isHuman && hitTank === S.humans[0]) {
      setStatus(`${shooter.name} scored a direct hit on you!`);
    } else if (shooter.isHuman) {
      setStatus(`DIRECT HIT! ${hitTank.name} destroyed!`);
    } else {
      setStatus(
        `${shooter.name} destroyed ${hitTank.name} with a direct hit!`
      );
    }
    // A kill only ends the game when a side is wiped out; otherwise the turn
    // must still hand over (next tank in the salvo).
    if (checkGameOver()) return;
    continueTurnAfter(shooter);
    return;
  }

  // Splash: every living enemy tank within the blast radius — teammates are
  // immune when teams are on, so a shell never hurts its own side.
  scene3d.explode(proj.pos.x, proj.pos.z, 2);
  const foes = roster().filter(
    (t) => t !== shooter && t.hp > 0 && isFoe(shooter, t)
  );
  const hits = [];
  for (const t of foes) {
    const dmg = Physics.splashDamage(Physics.groundDist(proj, t));
    if (dmg > 0) hits.push({ t, dmg });
  }
  if (hits.length > 0) {
    audio.explosion(false);
    for (const { t, dmg } of hits) {
      recordAttack(t, shooter, dmg);
      t.hp = Math.max(0, t.hp - dmg);
      if (t.hp === 0) destroyTank(t);
    }
    updateHUD();
    const parts = hits.map(
      ({ t, dmg }) =>
        `-${dmg} ${t.isHuman && t === S.humans[0] ? 'you' : t.name}`
    );
    const dead = hits.filter(({ t }) => t.hp === 0);
    setStatus(
      `Splash damage: ${parts.join(', ')}!` +
        (dead.length ? ` ${dead.map(({ t }) => t.name).join(' and ')} destroyed!` : '')
    );
    if (checkGameOver()) return;
    continueTurnAfter(shooter);
    return;
  }

  audio.impact();
  if (shooter.isHuman) {
    if (S.mode === 'turn') {
      setStatus('Missed!');
      continueTurnAfter(shooter);
    } else if (shooter === S.humans[0] && slidersInPlay()) {
      setStatus('Missed! You can fire again.');
    }
  } else {
    // A CPU miss: in turn mode the salvo advances; continuous mode just
    // keeps the auto-fire timer running.
    if (S.mode === 'turn') continueTurnAfter(shooter);
  }
}

// After a shot resolves, hand over. In turn mode control passes to the next
// living tank in roster order; in continuous mode nothing to do — the FIRE
// button is re-armed (or auto-fire pulls the trigger) by the main loop once
// the load rules allow another shot.
function continueTurnAfter(shooter) {
  if (S.mode === 'turn') beginTurns(shooter);
}

// Turn-mode salvo: control passes to the next living combatant after
// `afterTank` in roster order (humans first, then CPUs), wrapping back to the
// first living human once the salvo is exhausted.
function beginTurns(afterTank) {
  const r = roster();
  let i = afterTank ? r.indexOf(afterTank) + 1 : 0;
  while (i < r.length && r[i].hp <= 0) i++;
  if (i >= r.length) {
    i = 0;
    while (i < r.length && r[i].hp <= 0) i++;
  }
  startTurn(r[i]);
}

// Begin one tank's turn: humans aim on the shared sliders (hot-seat) and
// CPUs take their shot after a short aiming pause. Turn mode never
// auto-fires — Auto-fire only runs in continuous mode.
function startTurn(tank) {
  S.turnTank = tank;
  if (tank.isHuman) {
    S.phase = 'playerAim';
    syncSliders();
    scene3d.setTankElevation(tank, tank.aim.elev);
    setStatus(
      tank === S.humans[0]
        ? 'Your turn \u2014 aim with the sliders, then FIRE'
        : `${tank.name} \u2014 aim with the sliders, then FIRE`
    );
  } else {
    S.phase = 'cpuTurn';
    setStatus(`${tank.name} is aiming...`);
    const shot = cpuAim(tank);
    // The usual 900 ms aiming beat before the CPU pulls the trigger.
    setTimeout(() => {
      if (S.phase !== 'cpuTurn' || S.turnTank !== tank) return;
      fire(tank, shot.bearing, shot.elevation, shot.speed);
    }, 900);
  }
  updateTurnHighlight();
}

function clearShots() {
  for (const list of S.shots.values()) {
    for (const s of list) scene3d.dropShotVisual(s);
  }
  S.shots.clear();
}

// End the battle. `playerWon` picks the win/lose styling; `winnerTank` names
// a human champion when the last tank standing is not Player 1; `winnerTeam`
// names the winning team for team battles with no champion to name (e.g. a
// CPU-only demo). Nulls fall back to the classic "VICTORY!" / "DEMO OVER".
function endGame(playerWon, winnerTank = null, winnerTeam = null) {
  S.phase = 'gameOver';
  S.turnTank = null;
  updateTurnHighlight(); // no turn to mark once the battle is over
  clearShots();
  setTimeout(() => {
    let text;
    let cls;
    if (S.humans.length === 0) {
      // No humans on the field at all: a demo — quiet ending, winner named
      // by the surviving tank, the winning team, or nobody.
      text = winnerTank
        ? `${winnerTank.name} WINS!`
        : winnerTeam
          ? `${winnerTeam} WINS!`
          : 'DEMO OVER';
      cls = 'win';
    } else if (!playerWon) {
      text = 'YOU WERE DEFEATED';
      cls = 'lose';
    } else if (winnerTank && winnerTank !== S.humans[0]) {
      text = `${winnerTank.name} WINS!`;
      cls = 'win';
    } else {
      // No champion to name: a human team / Player 1 win.
      text = 'VICTORY!';
      cls = 'win';
    }
    overlayText.textContent = text;
    overlayText.className = cls;
    overlay.classList.remove('hidden');
    // Confetti celebrates human victories only — a CPU-only demo stays quiet.
    if (playerWon && S.humans.length > 0) burst();
  }, 700);
}

// Continuous mode: each CPU is an independent combatant. In landing mode it
// re-aims and fires again a short "thinking" delay after its previous shell
// resolves; in load-delay mode the fixed delay from the shot leaving the
// barrel is the only gate, so shells from different CPUs — and several from
// one CPU — can be in the air at the same time. The main loop polls each
// CPU's cooldown; no shared round-robin timer.
// The think beat is shared with a manual human's reload pause in continuous
// landing mode (finishShot arms it, canFireNow gates on it): every tank loads
// between shots on the same realism rule.
const THINK_MIN_MS = 900;
const THINK_MAX_MS = 4000;

function thinkDelayMs() {
  return THINK_MIN_MS + Math.random() * (THINK_MAX_MS - THINK_MIN_MS);
}

function scheduleCpuFire(cpu) {
  const delay = loadDelayMs();
  if (delay > 0) {
    // Fixed load delay — but stagger the opening so the first volley doesn't
    // land all at once; from then on the cadence is exactly the delay.
    cpu.nextFireAt = performance.now() + delay * Math.random();
  } else {
    cpu.nextFire = performance.now() + thinkDelayMs();
  }
}

function updateContinuousFiring() {
  if (S.phase !== 'continuous') return;
  const now = performance.now();
  for (const cpu of S.cpus) {
    if (cpu.hp <= 0) continue;
    if (loadDelayMs() > 0) {
      // Load delay only: the next shot leaves exactly the delay after the
      // last one, shell in the air or not.
      if (now >= (cpu.nextFireAt || 0)) {
        const shot = cpuAim(cpu);
        fire(cpu, shot.bearing, shot.elevation, shot.speed);
      }
    } else if (!S.shots.has(cpu) && now >= cpu.nextFire) {
      // Landing mode: one shell at a time, then the thinking delay.
      const shot = cpuAim(cpu);
      fire(cpu, shot.bearing, shot.elevation, shot.speed);
    }
  }
}

// Arm the opening volley. With auto-fire on, every tank — human and CPU —
// fires on the very first frame of the battle: the human via auto-fire (no
// cooldown at all), each CPU with its cooldown already elapsed. With auto-fire
// off, each CPU gets its own staggered cooldown instead, so the opening
// doesn't land all at once.
function armOpeningVolley() {
  if (S.autoFire) {
    for (const c of S.cpus) {
      c.nextFire = 0;
      c.nextFireAt = 0;
    }
  } else {
    S.cpus.forEach((c) => scheduleCpuFire(c));
  }
}

function showModeSelect() {
  S.mode = null;
  S.phase = 'menu';
  S.turnTank = null;
  document.body.classList.remove('in-game'); // menu screens: battlefield only
  document.body.classList.remove('two-human'); // legends back to the default
  document.body.classList.remove('demo');
  openOptionsBtn.classList.add('hidden');
  clearShots();
  overlay.classList.add('hidden');
  modeOverlay.classList.remove('hidden');
  buildHud(false); // hide personalities again on the menu
  updateTurnHighlight(); // menu has no active turn
  setStatus('Pick a mode to start');
}

// Abandon whatever is on screen and bring the title screen back over a fresh
// preview field — the same state the page starts in. The splash's Enter
// button re-opens the gateway to Battle Options from here.
function exitToTitle() {
  clearShots();
  S.mode = null;
  S.phase = 'menu';
  S.turnTank = null;
  overlay.classList.add('hidden');
  modeOverlay.classList.add('hidden');
  openOptionsBtn.classList.add('hidden'); // reappears once the splash is dismissed
  newWind(S.windMode);
  rebuildField(false); // fresh preview field for the title backdrop
  syncSliders();
  splashOverlay.classList.remove('dismissed');
  document.body.classList.remove('in-game');
  document.body.classList.remove('two-human');
  document.body.classList.remove('demo');
}

// Rebuild terrain and tanks from the current picker selections. Used for
// the live preview behind the Battle Options screen (reveal=false keeps
// personalities hidden) and at game start (reveal=true).
function rebuildField(reveal) {
  // Fresh HP so the menu preview's floating cards never show a stale score
  // from a finished game.
  for (const h of S.humans) h.hp = 100;
  // body.teams mirrors the Teams setting for the CSS: demo hides the left
  // HUD panel (no humans) unless teams fill it with Team 1's rows.
  document.body.classList.toggle('teams', teamsOn());
  // Wipe last battle's shell/trail/trace visuals before the tanks are
  // replaced — the old tank objects are discarded, and their traces would
  // otherwise linger on the field.
  scene3d.clearShotVisuals();
  for (const t of roster()) scene3d.removeTank(t);
  S.heightFn = makeTerrain(S.terrainType);
  scene3d.setFieldScale(MAP_SCALES[S.mapSize]); // camera/fog/shadow follow
  scene3d.setTerrain(S.heightFn); // ground + grid rebuild at the new extent
  makeHumans(S.humanCount);
  makeCpus(S.cpuCount);
  assignTeams(); // team split before placement, so arcs can seat each team
  buildHud(reveal);
  placeTanks();
  // Dashed divider between the team halves (null bearing clears it when
  // teams are off); placeTanks() has just drawn the split bearing.
  scene3d.setTeamLine(S.teamSplit);
  for (const t of roster()) {
    // Hull wears the team color when teams are on; the turret keeps the tank's
    // individual seat color either way, and the card's HP bar follows the team.
    const hullHex = teamsOn() ? TEAM_COLORS[t.team] : t.colorHex;
    scene3d.addTank(t, t.x, t.z, t.colorHex, hullHex);
    scene3d.setTankTransform(t);
    scene3d.setTankElevation(t, t.aim.elev);
    scene3d.setTrace(null, t);
  }
  // Keep the sliders tracking the freshly placed tanks.
  syncSliders();
  // Battle UI (the floating name/health cards) stays hidden on preview
  // fields — startGame() reveals them once the battle actually begins.
  setCardsVisible(false);
}

function startGame(mode) {
  S.mode = mode;
  document.body.classList.add('in-game'); // HUD + aiming controls appear with the battle
  modeOverlay.classList.add('hidden');
  newWind(S.windMode);
  S.attacks.clear(); // fresh damage memory each game
  // Rebuild the field for the selected terrain, human count, and CPU count.
  // Tanks killed in a previous game are gone from the scene, so recreate
  // them all.
  rebuildField(true); // personalities revealed once the battle starts
  // Stop the menu spin and rotate the field so the lead tank — placed at
  // a random angle each game — sits near the bottom of the screen. The camera
  // looks at the origin from (-120, 820, 1080), so the bottom of the screen
  // is that camera azimuth; a scene rotation of θ shifts every world azimuth
  // by −θ, hence θ = tankAngle − cameraAngle. Demo has no humans, so the
  // first CPU leads.
  const CAM_AZIMUTH = Math.atan2(1080, -120);
  const focus = S.humans[0] || S.cpus[0];
  scene3d.scene.rotation.y = Math.atan2(focus.z, focus.x) - CAM_AZIMUTH;
  setCardsVisible(true); // battle UI appears with the battle
  updateHUD();
  // 2-human continuous: keyboard-only battle — the control panel hides and
  // the two key legends take its place. Demo: no humans at all — the control
  // panel and both legends hide too (body.demo).
  const two = twoHumanContinuous();
  document.body.classList.toggle('two-human', two);
  document.body.classList.toggle('demo', mode === 'demo');
  updateKeyLegends();
  updateAimReadouts();
  // Roster summary for the opening status line: the enemy team when teams
  // are on, otherwise extra humans first, then CPUs.
  let foeText;
  if (teamsOn() && S.humans.length > 0) {
    const foeTeam = S.humans[0].team === 0 ? 1 : 0;
    foeText = `Team ${foeTeam + 1}`;
  } else {
    const bits = [];
    if (S.humans.length > 1) bits.push(`${S.humans.length} players`);
    if (S.cpus.length === 1) bits.push('the CPU');
    else if (S.cpus.length > 1) bits.push(`${S.cpus.length} CPUs`);
    foeText = bits.length ? bits.join(' + ') : 'the field';
  }
  if (mode === 'demo') {
    // Demo: a CPU-only free-for-all running on the continuous machinery —
    // nobody aims, the player just watches.
    S.phase = 'continuous';
    setStatus(
      teamsOn()
        ? `Demo mode — ${TEAM_NAMES[0]} vs ${TEAM_NAMES[1]}, sit back and watch!`
        : `Demo mode — ${S.cpus.length} CPUs battle it out, sit back and watch!`
    );
    armOpeningVolley(); // simultaneous with auto-fire, staggered otherwise
  } else if (mode === 'continuous') {
    S.phase = 'continuous';
    setStatus(`Continuous mode — fire whenever you are! vs ${foeText}`);
    armOpeningVolley(); // simultaneous with auto-fire, staggered otherwise
  } else {
    // Turn-based: Player 1 opens the salvo. startTurn seeds the aim/sliders.
    startTurn(S.humans[0]);
    setStatus(`Turn-based vs ${foeText} — aim with the sliders, then FIRE`);
  }
  updateTurnHighlight();
}

// --- main loop ---
let last = null;
function frame(ts) {
  const dt = Math.min(
    0.05,
    last === null ? 0.016 : (ts - last) / 1000
  );
  last = ts;

  // The preview turns slowly around the flagpole on every menu screen — the
  // splash, the gateway, and Battle Options alike. The spin only stops when
  // a battle actually starts (phase leaves 'menu'), so the field sits still
  // at bearing 0 and slider angles match the world.
  if (S.phase === 'menu') {
    scene3d.scene.rotation.y += dt * 0.12;
  }

  // Variable wind gusting: advance the wind, then mirror it on screen.
  updateWind(dt);

  // Keyboard aiming: apply any held aim/power keys once per frame. The
  // per-frame flags (reset here) feed the in-world aim label and indicators.
  for (const h of S.humans) {
    h._driven = false;
    h._dirHeld = false;
    h._elevHeld = false;
    h._powerHeld = false;
  }
  applyHeldKeys(dt);
  updateAimLabels(dt);
  if (S.wind) {
    scene3d.setWindIndicator(
      S.wind.angle,
      S.wind.strength,
      S.wind.variable,
      ts / 1000
    );
  }

  // Continuous mode: let each CPU fire independently once its cooldown is up.
  updateContinuousFiring();

  // Auto-fire: human tanks pull their own trigger when the load rules allow.
  updateAutoFire();

  // The FIRE button mirrors the load rules for the slider-driven human.
  updateFireButton();

  // Shells are culled once they sail well past the (scaled) field, so a
  // bigger map never stalls a turn on a shell landing off it. In delay mode
  // a shooter can have several shells in the air at once; each is stepped
  // and resolved independently.
  const halfField = 700 * MAP_SCALES[S.mapSize];
  for (const shooter of roster()) {
    const list = S.shots.get(shooter);
    if (!list) continue;
    for (let i = list.length - 1; i >= 0; i--) {
      const shot = list[i];
      // A shell can be consumed mid-loop: finishShot resolves it right here,
      // and a game ending inside finishShot clears every list (clearShots).
      // Re-check that the shell is still tracked before stepping or drawing
      // it — updateProjectile rebuilds a spent shell's visuals lazily, and a
      // shell that is no longer tracked would never be hidden or dropped
      // again, freezing its shell + trail on the field forever.
      const live = S.shots.get(shooter);
      if (!live || live.indexOf(shot) === -1) continue;
      if (!shot.proj.done) {
        Physics.step(shot.proj, dt, S.wind, S.heightFn, halfField);
        if (shot.proj.done || findDirectHit(shot.proj, shooter)) {
          finishShot(shooter, shot);
          continue; // resolved: finishShot already dropped its visuals
        }
      }
      scene3d.updateProjectile(shot, shooter);
    }
  }
  scene3d.render(dt);
  requestAnimationFrame(frame);
}

function onResize() {
  // The stage is the whole window; match the renderer to its real size.
  scene3d.resize(stage.clientWidth, stage.clientHeight);
}
window.addEventListener('resize', onResize);

onResize();
updateHUD();
// Battle-options Exit button (top right): back to the title screen. No
// battle is in progress on this screen, so no confirmation is needed.
document.getElementById('mode-exit').addEventListener('click', exitToTitle);

// The mode buttons (Turn-Based / Continuous) plus the wind, CPU-count, and
// terrain pickers all feed into one big Start Battle button.
document.getElementById('start-battle').addEventListener('click', () => {
  startGame(S.gameMode);
});

// Game mode picked on the mode screen. Switching modes can change the
// human-player ceiling (4 in Turn-Based, 2 in Continuous, none in Demo),
// so the pickers are re-clamped and the preview field refreshed.
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mode-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    S.gameMode = btn.dataset.mode;
    clampPickers();
    rebuildField(false);
  });
});

// Human player count picked on the mode screen (1–4 in Turn-Based, 1–2 in
// Continuous, the 0 seat in Demo); refreshes the preview field behind the
// overlay. The CPU picker is independent — its count is what you get —
// though options that would push the total past 8 are hidden, and 2+ humans
// unlock the CPU "0" option for a pure-human battle.
document.querySelectorAll('.human-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.human-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    S.humanCount = +btn.dataset.count;
    clampPickers();
    rebuildField(false);
  });
});

// Keep both count pickers legal: the total roster never exceeds
// MAX_TOTAL_PLAYERS, demo seats no humans and fields at least 2 CPUs,
// continuous seats at most 2 humans, and 0 CPUs is only offered — and only
// kept — with 2+ humans. The human row stays visible in every mode: demo
// offers just its 0 seat, the other modes offer 1..max. Unavailable options
// are hidden, never disabled; the (possibly clamped) selections are
// reflected on the buttons. The Teams row follows: a two-player roster
// (2+0, 1+1, or demo's 0+2) would only split into a 1v1 free-for-all, so
// the whole row hides and teams stay off; otherwise 'sides' needs both a
// human and a CPU side, so it hides (and falls back to Random) whenever
// either count is 0.
function clampPickers() {
  const demo = S.gameMode === 'demo';
  const max = MAX_HUMANS[S.gameMode]; // 0 in demo
  S.humanCount = demo ? 0 : Math.min(Math.max(1, S.humanCount), max);
  if (S.cpuCount === 0 && (S.humanCount < 2 || demo)) S.cpuCount = 1;
  if (demo && S.cpuCount < 2) S.cpuCount = 2; // demo minimum: 2 CPUs
  const maxCpus = MAX_TOTAL_PLAYERS - S.humanCount;
  if (S.cpuCount > maxCpus) S.cpuCount = maxCpus;
  document.querySelectorAll('.human-btn').forEach((b) => {
    const n = +b.dataset.count;
    // Demo shows only the 0 seat; every other mode hides 0 and shows
    // 1..max (capped by the mode's human ceiling).
    b.classList.toggle('hidden', demo ? n !== 0 : n === 0 || n > max);
    b.classList.toggle('active', n === S.humanCount);
  });
  document.querySelectorAll('.cpu-btn').forEach((b) => {
    const n = +b.dataset.count;
    // The 0 option follows the 2+ humans rule; 1 is hidden in demo (its
    // minimum is 2); every option above the total-8 cap is hidden outright.
    b.classList.toggle('hidden', n === 0 ? S.humanCount < 2 || demo : n > maxCpus || (demo && n < 2));
    b.classList.toggle('active', n === S.cpuCount);
  });
  // Teams: a two-player roster (2+0, 1+1, or demo's 0+2) would only split
  // into a 1v1, so the row hides entirely and teams force back off.
  // 'sides' is meaningless without both a human and a CPU side either way.
  const duo = S.humanCount + S.cpuCount === 2;
  if (duo && S.teamsMode !== 'off') S.teamsMode = 'off';
  const sidesNeedsBoth = S.humanCount === 0 || S.cpuCount === 0;
  if (S.teamsMode === 'sides' && sidesNeedsBoth) S.teamsMode = 'random';
  document.getElementById('teams-row').classList.toggle('hidden', duo);
  document.querySelectorAll('.teams-btn').forEach((b) => {
    const v = b.dataset.teams;
    b.classList.toggle('hidden', v === 'sides' && sidesNeedsBoth);
    b.classList.toggle('active', v === S.teamsMode);
  });
  // Auto-fire is a continuous-mode thing (demo runs on the same machinery,
  // but fields no humans, so it stays a no-op there); turn-based never
  // auto-fires, so the row hides there.
  document.getElementById('autofire-row').classList.toggle('hidden', S.gameMode === 'turn');
  // Reload is a continuous-mode thing too: turn-based seats exactly one shell
  // per turn and hands over only when it lands, so shells can never overlap
  // and the delay rule is moot — the row hides there (and loadDelayMs ignores
  // the picker in turn mode either way). With auto-fire off the rule is always
  // 'on landing' — a fixed muzzle cadence is an auto-fire feature — so the
  // 2s/5s options don't exist, a stale delay selection falls back to landing,
  // and the row keeps showing the enforced rule alone.
  if (!S.autoFire) S.reloadMode = 'landing';
  document.getElementById('reload-row').classList.toggle('hidden', S.gameMode === 'turn');
  document.querySelectorAll('.reload-btn').forEach((b) => {
    b.classList.toggle('hidden', b.dataset.reload !== 'landing' && !S.autoFire);
    b.classList.toggle('active', b.dataset.reload === S.reloadMode);
  });
}

// CPU player count (1–8; demo can field up to 8) picked on the mode screen;
// refreshes the preview field behind the overlay. Re-runs clampPickers so a
// count change re-evaluates the Teams row (sides hiding, a two-player
// roster hiding the whole row).
document.querySelectorAll('.cpu-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.cpu-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    S.cpuCount = +btn.dataset.count;
    clampPickers();
    rebuildField(false);
  });
});

// Terrain type picked on the mode screen; refreshes the preview field.
document.querySelectorAll('.terrain-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.terrain-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    S.terrainType = btn.dataset.terrain;
    rebuildField(false);
  });
});

// Map size picked on the mode screen (Small / Medium / Large); the whole
// battlefield extent — field, camera, fog — rescales in the preview.
document.querySelectorAll('.map-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.map-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    S.mapSize = btn.dataset.size;
    rebuildField(false);
  });
});

// Tank placement pattern picked on the mode screen (Perimeter / Random /
// Scatter); refreshes the preview field behind the overlay.
document.querySelectorAll('.placement-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.placement-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    S.placement = btn.dataset.placement;
    rebuildField(false);
  });
});

// Wind mode picked on the mode screen: None / Steady / Shifting. The
// preview wind is re-rolled so the flagpole reacts immediately.
document.querySelectorAll('.wind-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.wind-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    S.windMode = btn.dataset.wind;
    newWind(S.windMode);
  });
});

// Teams formation picked on the mode screen: Off (free-for-all), Random
// (even split), or Humans vs CPU. Refreshes the preview field so team
// hulls and the grouped HUD show up behind the overlay.
document.querySelectorAll('.teams-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    S.teamsMode = btn.dataset.teams;
    clampPickers();
    rebuildField(false);
  });
});

// Auto-fire picked on the mode screen: Off (you pull the trigger yourself)
// or On (human tanks fire automatically, with their current aim, whenever
// the load rules allow). Continuous mode only — clampPickers hides the row
// in turn-based (and demo fields no humans, so it is a no-op there). The
// Reload row follows the toggle: with auto-fire off the delay options don't
// exist and the rule is forced back to 'on landing' (clampPickers).
document.querySelectorAll('.autofire-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.autofire-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    S.autoFire = btn.dataset.autofire === 'on';
    clampPickers(); // re-interlock the Reload row with the new auto-fire state
  });
});

// Reload rule picked on the mode screen: On landing (the classic rule — one
// shell at a time, the next shot waits for it to land) or a fixed load delay
// of 2 or 5 seconds (the next shot is ready that long after the last one left
// the barrel, even if it is still flying). Applies to CPU tanks too. A
// continuous-mode rule with an auto-fire interlock: the delay options exist
// only while auto-fire is on — with it off the row offers just 'On landing'
// and clampPickers forces the selection (loadDelayMs agrees). Turn-based
// hides the whole row; one shell per turn always waits for its landing.
document.querySelectorAll('.reload-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.reload-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    S.reloadMode = btn.dataset.reload;
  });
});

// The splash owns the initial view: the options screen stays hidden until
// the floating gateway button is clicked. FIRE must stay disabled until a
// battle actually starts.
fireBtn.disabled = true;
requestAnimationFrame(frame);
// Debug handle for browser-side testing
window.__game = { S, scene3d, audio };
