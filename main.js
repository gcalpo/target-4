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
const hpEls = {
  player: document.getElementById('hp-player'),
  cpus: [],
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
// Distinct turret colors for CPU 1..7 so players can tell them apart.
const CPU_COLORS = [
  0xf56565, // red
  0xfb923c, // orange
  0xa78bfa, // purple
  0x60a5fa, // blue
  0xf472b6, // pink
  0xa3e635, // lime
  0x22d3ee, // cyan
];

const S = {
  // menu | playerAim | inFlight | cpuTurn (turn mode) | continuous (continuous mode) | gameOver
  phase: 'menu',
  mode: null, // 'turn' | 'continuous'
  cpuCount: 3, // selected on the mode screen, 1–7
  player: { x: 0, z: 0, hp: 100, facing: 0, name: 'You' },
  cpus: [], // free-for-all: each CPU picks its own target
  // One live shot per shooter; continuous mode allows one per shooter at once.
  shots: new Map(),
  // Damage memory: victim tank → [{ from, dmg, t }], feeds the Avenger
  // personality's retaliation targeting. Reset each game.
  attacks: new Map(),
  wind: null, // { angle, strength } — strength kept hidden from the player
  terrainType: 'hills', // picked on the mode screen: flat | hills | mountains | peaks
  windMode: 'shifting', // picked on the mode screen: none | steady | shifting
  gameMode: 'continuous', // picked on the mode screen: turn | continuous
  heightFn: makeTerrain('hills'), // terrain height sampler, rebuilt each game
};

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

// Drop all tanks evenly spaced around the field on a circle, each already
// aimed at the field centre. With one CPU this reproduces the classic
// mirror-image placement.
function placeTanks() {
  const n = S.cpus.length;
  const a = Math.random() * Math.PI * 2;
  const R = 520 + Math.random() * 120; // 520–640 units from center
  S.player.x = Math.cos(a) * R;
  S.player.z = Math.sin(a) * R;
  S.player.facing = Math.atan2(-S.player.z, -S.player.x);
  for (let i = 0; i < n; i++) {
    const ang = a + ((i + 1) * Math.PI * 2) / (n + 1);
    const c = S.cpus[i];
    c.x = Math.cos(ang) * R;
    c.z = Math.sin(ang) * R;
    c.facing = Math.atan2(-c.z, -c.x);
  }
}

// Keep the direction slider in sync with the player's facing.
function syncDirectionSlider() {
  const deg = Math.round(
    ((S.player.facing * 180) / Math.PI + 360) % 360
  );
  directionInput.value = String(deg);
  directionVal.textContent = deg + '\u00B0';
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

// Rebuild the CPU side of the HUD: one HP bar per CPU player, each tinted
// with that CPU's tank color. Personality labels are only revealed once a
// game actually starts (`reveal`), so the mode screen stays a mystery.
function buildCpuHud(n, reveal = false) {
  cpuSide.textContent = '';
  hpEls.cpus = [];
  for (let i = 0; i < n; i++) {
    const row = document.createElement('div');
    row.className = 'fighter';
    const name = document.createElement('span');
    name.className = 'name';
    const suffix = reveal ? ` · ${S.cpus[i].personality.label}` : '';
    name.textContent = n === 1 ? `CPU${suffix}` : `CPU ${i + 1}${suffix}`;
    const bar = document.createElement('div');
    bar.className = 'hpbar';
    const fill = document.createElement('div');
    fill.className = 'hpfill';
    fill.style.background = tankGradient(CPU_COLORS[i % CPU_COLORS.length]);
    bar.appendChild(fill);
    row.append(name, bar);
    cpuSide.appendChild(row);
    hpEls.cpus.push(fill);
  }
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
syncDirectionSlider();

function setStatus(txt) {
  statusEl.textContent = txt;
}

function updateHUD() {
  hpEls.player.style.width = Math.max(0, S.player.hp) + '%';
  scene3d.refreshCard(S.player);
  S.cpus.forEach((c, i) => {
    if (hpEls.cpus[i]) hpEls.cpus[i].style.width = Math.max(0, c.hp) + '%';
    scene3d.refreshCard(c);
  });
}

// In turn mode, mark whose turn it is with a glow on the HUD: the player's
// column while aiming, the CPU row of whoever is aiming/firing. Every other
// phase (in flight, continuous, menu, game over) shows no highlight.
function updateTurnHighlight() {
  const inTurn = S.mode === 'turn';
  youSide.classList.toggle('active-turn', inTurn && S.phase === 'playerAim');
  cpuSide.querySelectorAll('.fighter').forEach((row, i) => {
    row.classList.toggle(
      'active-turn',
      inTurn && S.phase === 'cpuTurn' && i === turnCpuIdx
    );
  });
}

// Aim setters: single source of truth shared by the sliders, the keyboard,
// and syncDirectionSlider(). Each keeps the slider, its readout, and the 3D
// turret in step.
function setDirection(deg) {
  directionInput.value = String(deg);
  directionVal.textContent = deg + '\u00B0';
  S.player.facing = (deg * Math.PI) / 180;
  scene3d.setTankTransform(S.player);
}

function setElevation(deg) {
  angleInput.value = String(deg);
  angleVal.textContent = deg + '\u00B0';
  // Live-preview the barrel pitch as the value moves (player's tank only).
  scene3d.setTankElevation(S.player, deg);
}

function setVelocity(v) {
  velInput.value = String(v);
  velVal.textContent = String(v);
}

// Direction slider: yaw the player's turret live, 0–359° in world
// (x, z) convention to match the bearing used at launch time.
directionInput.addEventListener('input', () => setDirection(+directionInput.value));
angleInput.addEventListener('input', () => setElevation(+angleInput.value));
velInput.addEventListener('input', () => setVelocity(+velInput.value));

function playerFire() {
  if (fireBtn.disabled || S.shots.has(S.player)) return;
  if (S.phase !== 'playerAim' && S.phase !== 'continuous') return;
  const bearing = (+directionInput.value * Math.PI) / 180;
  fire(S.player, bearing, +angleInput.value, +velInput.value);
}

fireBtn.addEventListener('click', playerFire);

// --- keyboard controls ---
// Hold ← → (or A/D) to swing the turret, ↑ ↓ (or W/S) to raise/lower the
// barrel, R / F (or - / +) to change velocity; held keys are applied
// continuously in the main loop. Space fires. Enter activates the primary
// button of whichever screen is up (splash, Battle Options gateway, Start
// Battle, Rematch); Escape backs out of the exit confirmation. A focused
// slider keeps its native arrow-key behaviour, so those keys are never
// doubled.
const heldKeys = new Set();
const DIRECTION_SPEED = 70; // degrees per second
const ELEVATION_SPEED = 35; // degrees per second
const VELOCITY_SPEED = 300; // velocity units per second
const AIM_KEYS = {
  ArrowLeft: 'left', a: 'left', A: 'left',
  ArrowRight: 'right', d: 'right', D: 'right',
  ArrowUp: 'up', w: 'up', W: 'up',
  ArrowDown: 'down', s: 'down', S: 'down',
  '-': 'minus', _: 'minus',
  '=': 'plus', '+': 'plus',
  r: 'plus', R: 'plus',      // R raises power
  f: 'minus', F: 'minus',    // F lowers power
};

window.addEventListener('keydown', (e) => {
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

// Continuous key aiming, applied once per frame while a battle is live.
function applyHeldKeys(dt) {
  if (heldKeys.size === 0) return;
  if (S.phase !== 'playerAim' && S.phase !== 'continuous') return;
  if (heldKeys.has('left') || heldKeys.has('right')) {
    let deg = +directionInput.value;
    if (heldKeys.has('left')) deg -= DIRECTION_SPEED * dt;
    if (heldKeys.has('right')) deg += DIRECTION_SPEED * dt;
    setDirection(Math.round(((deg % 360) + 360) % 360));
  }
  if (heldKeys.has('up') || heldKeys.has('down')) {
    let deg = +angleInput.value;
    if (heldKeys.has('up')) deg += ELEVATION_SPEED * dt;
    if (heldKeys.has('down')) deg -= ELEVATION_SPEED * dt;
    setElevation(Math.round(Math.max(5, Math.min(85, deg))));
  }
  if (heldKeys.has('minus') || heldKeys.has('plus')) {
    let v = +velInput.value;
    if (heldKeys.has('minus')) v -= VELOCITY_SPEED * dt;
    if (heldKeys.has('plus')) v += VELOCITY_SPEED * dt;
    setVelocity(Math.round(Math.max(200, Math.min(1000, v))));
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
  S.shots.set(shooter, {
    proj: Physics.launch(shooter, bearing, elevation, speed, startY),
  });
  scene3d.setTrace(null, shooter);
  if (shooter === S.player) {
    fireBtn.disabled = true;
    if (S.mode === 'turn') S.phase = 'inFlight';
  }
  setStatus(
    shooter === S.player
      ? 'Shot away!'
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

// Free-for-all: a shell can directly hit any living tank but its shooter.
function findDirectHit(proj, shooter) {
  for (const t of [S.player, ...S.cpus]) {
    if (t === shooter || t.hp <= 0) continue;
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

// Aim a CPU at its personality-chosen target and orient its turret.
function cpuAim(cpu) {
  const foes = [S.player, ...S.cpus].filter((t) => t !== cpu && t.hp > 0);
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

function finishShot(shooter) {
  const { proj } = S.shots.get(shooter);
  S.shots.delete(shooter);
  scene3d.setTrace(proj.points, shooter); // persistent trace of the shot

  // Continuous mode: the CPU's cooldown restarts once its shell has landed,
  // so it "thinks" and fires again a moment later.
  if (S.mode === 'continuous' && shooter !== S.player) scheduleCpuFire(shooter);

  const hitTank = findDirectHit(proj, shooter);
  if (hitTank) {
    scene3d.explode(proj.pos.x, proj.pos.z, 4);
    audio.explosion(true);
    recordAttack(hitTank, shooter, 100);
    hitTank.hp = 0;
    updateHUD();
    scene3d.removeTank(hitTank);
    if (hitTank === S.player) {
      setStatus(`${shooter.name} scored a direct hit on you!`);
      endGame(false);
    } else {
      setStatus(
        shooter === S.player
          ? `DIRECT HIT! ${hitTank.name} destroyed!`
          : `${shooter.name} destroyed ${hitTank.name} with a direct hit!`
      );
      if (allCpusDead()) {
        endGame(true);
      } else {
        // The kill didn't end the game: the turn must still hand over
        // (next CPU in the salvo, or back to the player).
        continueTurnAfter(shooter);
      }
    }
    return;
  }

  // Splash: every living tank except the shooter within the blast radius —
  // including other CPUs (free-for-all friendly fire).
  scene3d.explode(proj.pos.x, proj.pos.z, 2);
  const foes = [S.player, ...S.cpus].filter(
    (t) => t !== shooter && t.hp > 0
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
      if (t.hp === 0) scene3d.removeTank(t);
    }
    updateHUD();
    const parts = hits.map(
      ({ t, dmg }) => `-${dmg} ${t === S.player ? 'you' : t.name}`
    );
    const dead = hits.filter(({ t }) => t.hp === 0);
    setStatus(
      `Splash damage: ${parts.join(', ')}!` +
        (dead.length ? ` ${dead.map(({ t }) => t.name).join(' and ')} destroyed!` : '')
    );
    if (S.player.hp <= 0) {
      endGame(false);
      return;
    }
    if (allCpusDead()) {
      endGame(true);
      return;
    }
    continueTurnAfter(shooter);
    return;
  }

  audio.impact();
  if (shooter === S.player) {
    if (S.mode === 'turn') {
      setStatus('Missed! CPU returning fire...');
      beginCpuTurns();
    } else {
      fireBtn.disabled = false;
      setStatus('Missed! You can fire again.');
    }
  } else {
    // A CPU miss: in turn mode the salvo advances; continuous mode just
    // keeps the auto-fire timer running.
    if (S.mode === 'turn') continueTurnAfter(shooter);
  }
}

// After a CPU shot resolves in turn mode, hand over to the next living CPU,
// or back to the player if the salvo is exhausted.
function continueTurnAfter(shooter) {
  if (shooter === S.player) {
    if (S.mode === 'turn') beginCpuTurns();
    else fireBtn.disabled = false;
  } else if (S.mode === 'turn') {
    turnCpuIdx++;
    runNextCpuTurn();
  }
}

function nextPlayerTurn() {
  S.phase = 'playerAim';
  fireBtn.disabled = false;
  setStatus('Your turn \u2014 aim with the sliders, then FIRE');
  updateTurnHighlight();
}

// Turn-mode CPU salvo: after the player fires, each living CPU takes a turn
// in sequence, then control returns to the player.
let turnCpuIdx = 0;

function beginCpuTurns() {
  S.phase = 'cpuTurn';
  turnCpuIdx = 0;
  runNextCpuTurn();
}

function runNextCpuTurn() {
  // Skip any CPUs already destroyed (e.g. by friendly-fire splash).
  while (turnCpuIdx < S.cpus.length && S.cpus[turnCpuIdx].hp <= 0) {
    turnCpuIdx++;
  }
  if (turnCpuIdx >= S.cpus.length) {
    nextPlayerTurn();
    return;
  }
  const cpu = S.cpus[turnCpuIdx];
  setStatus(`${cpu.name} is aiming...`);
  updateTurnHighlight();
  const shot = cpuAim(cpu);
  setTimeout(() => {
    if (S.phase !== 'cpuTurn') return;
    fire(cpu, shot.bearing, shot.elevation, shot.speed);
  }, 900);
}

function clearShots() {
  S.shots.clear();
}

function endGame(playerWon) {
  S.phase = 'gameOver';
  updateTurnHighlight(); // no turn to mark once the battle is over
  clearShots();
  setTimeout(() => {
    overlayText.textContent = playerWon ? 'VICTORY!' : 'YOU WERE DEFEATED';
    overlayText.className = playerWon ? 'win' : 'lose';
    overlay.classList.remove('hidden');
    if (playerWon) burst();
  }, 700);
}

// Continuous mode: each CPU is an independent combatant. It re-aims and fires
// again a short "thinking" delay after its previous shell resolves, so shells
// from different CPUs can be in the air at the same time. The main loop polls
// each CPU's cooldown; no shared round-robin timer.
const CPU_THINK_MIN_MS = 900;
const CPU_THINK_MAX_MS = 4000;

function scheduleCpuFire(cpu) {
  cpu.nextFire =
    performance.now() +
    CPU_THINK_MIN_MS +
    Math.random() * (CPU_THINK_MAX_MS - CPU_THINK_MIN_MS);
}

function updateContinuousFiring() {
  if (S.phase !== 'continuous') return;
  const now = performance.now();
  for (const cpu of S.cpus) {
    if (cpu.hp > 0 && !S.shots.has(cpu) && now >= cpu.nextFire) {
      const shot = cpuAim(cpu);
      fire(cpu, shot.bearing, shot.elevation, shot.speed);
    }
  }
}

function showModeSelect() {
  S.mode = null;
  S.phase = 'menu';
  document.body.classList.remove('in-game'); // menu screens: battlefield only
  openOptionsBtn.classList.add('hidden');
  clearShots();
  fireBtn.disabled = true;
  overlay.classList.add('hidden');
  modeOverlay.classList.remove('hidden');
  buildCpuHud(S.cpus.length, false); // hide personalities again on the menu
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
  overlay.classList.add('hidden');
  modeOverlay.classList.add('hidden');
  openOptionsBtn.classList.add('hidden'); // reappears once the splash is dismissed
  fireBtn.disabled = true;
  newWind(S.windMode);
  rebuildField(false); // fresh preview field for the title backdrop
  syncDirectionSlider();
  splashOverlay.classList.remove('dismissed');
  document.body.classList.remove('in-game');
}

// Rebuild terrain and tanks from the current picker selections. Used for
// the live preview behind the Battle Options screen (reveal=false keeps
// personalities hidden) and at game start (reveal=true).
function rebuildField(reveal) {
  // Fresh HP so the menu preview's floating cards never show a stale score
  // from a finished game.
  S.player.hp = 100;
  // Wipe last battle's shell/trail/trace visuals before the tanks are
  // replaced — the old CPU objects are discarded, and their traces would
  // otherwise linger on the field.
  scene3d.clearShotVisuals();
  scene3d.removeTank(S.player);
  for (const c of S.cpus) scene3d.removeTank(c);
  S.heightFn = makeTerrain(S.terrainType);
  scene3d.setTerrain(S.heightFn);
  makeCpus(S.cpuCount);
  buildCpuHud(S.cpuCount, reveal);
  placeTanks();
  scene3d.addTank(S.player, S.player.x, S.player.z, 0x2dd4bf);
  S.cpus.forEach((c, i) =>
    scene3d.addTank(c, c.x, c.z, CPU_COLORS[i % CPU_COLORS.length])
  );
  scene3d.setTankTransform(S.player);
  for (const c of S.cpus) {
    scene3d.setTankTransform(c);
    scene3d.setTrace(null, c);
  }
  scene3d.setTrace(null, S.player);
  // Battle UI (the floating name/health cards) stays hidden on preview
  // fields — startGame() reveals them once the battle actually begins.
  setCardsVisible(false);
}

function startGame(mode) {
  S.mode = mode;
  document.body.classList.add('in-game'); // HUD + aiming controls appear with the battle
  modeOverlay.classList.add('hidden');
  newWind(S.windMode);
  S.player.hp = 100;
  S.attacks.clear(); // fresh damage memory each game
  // Rebuild the field for the selected terrain and CPU count. Tanks killed
  // in a previous game are gone from the scene, so recreate them all.
  rebuildField(true); // personalities revealed once the battle starts
  // Stop the menu spin and rotate the field so the player's tank — placed at
  // a random angle each game — sits near the bottom of the screen. The camera
  // looks at the origin from (-120, 820, 1080), so the bottom of the screen
  // is that camera azimuth; a scene rotation of θ shifts every world azimuth
  // by −θ, hence θ = playerAngle − cameraAngle.
  const CAM_AZIMUTH = Math.atan2(1080, -120);
  scene3d.scene.rotation.y =
    Math.atan2(S.player.z, S.player.x) - CAM_AZIMUTH;
  setCardsVisible(true); // battle UI appears with the battle
  syncDirectionSlider();
  fireBtn.disabled = false;
  updateHUD();
  const foeText =
    S.cpuCount === 1 ? 'the CPU' : `${S.cpuCount} CPUs — free-for-all`;
  if (mode === 'continuous') {
    S.phase = 'continuous';
    setStatus(`Continuous mode — fire whenever you are! vs ${foeText}`);
    // Each CPU gets its own initial cooldown so the opening volley doesn't
    // land all at once.
    S.cpus.forEach((c) => scheduleCpuFire(c));
  } else {
    S.phase = 'playerAim';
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

  // Keyboard aiming: apply any held aim/power keys once per frame.
  applyHeldKeys(dt);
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

  for (const shooter of [S.player, ...S.cpus]) {
    const shot = S.shots.get(shooter);
    if (shot && !shot.proj.done) {
      Physics.step(shot.proj, dt, S.wind, S.heightFn);
      if (shot.proj.done || findDirectHit(shot.proj, shooter)) {
        finishShot(shooter);
      }
    }
    scene3d.updateProjectile(shot, shooter);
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
// The mode buttons (Turn-Based / Continuous) plus the wind, CPU-count, and
// terrain pickers all feed into one big Start Battle button.
document.getElementById('start-battle').addEventListener('click', () => {
  startGame(S.gameMode);
});

// Game mode picked on the mode screen.
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mode-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    S.gameMode = btn.dataset.mode;
  });
});

// CPU player count (1–7) picked on the mode screen; refreshes the preview
// field behind the overlay.
document.querySelectorAll('.cpu-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.cpu-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    S.cpuCount = +btn.dataset.count;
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

// The splash owns the initial view: the options screen stays hidden until
// the floating gateway button is clicked. FIRE must stay disabled until a
// battle actually starts.
fireBtn.disabled = true;
requestAnimationFrame(frame);
// Debug handle for browser-side testing
window.__game = { S, scene3d, audio };
