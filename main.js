// main.js — game state machine, input, turn flow (3D edition)

import { Scene3D } from './render.js';
import { Physics } from './physics.js';
import { AI } from './ai.js';
import { AudioEngine } from './audio.js';
import { burst } from './confetti.js';

const canvas = document.getElementById('game');
const stage = document.getElementById('stage');
const scene3d = new Scene3D(canvas);
const audio = new AudioEngine();

const statusEl = document.getElementById('status');
const overlay = document.getElementById('overlay');
const modeOverlay = document.getElementById('mode-overlay');
const overlayText = document.getElementById('overlay-text');
const hpEls = {
  player: document.getElementById('hp-player'),
  cpu: document.getElementById('hp-cpu'),
};
const directionInput = document.getElementById('direction');
const directionVal = document.getElementById('dir-val');
const angleInput = document.getElementById('angle');
const angleVal = document.getElementById('angle-val');
const velInput = document.getElementById('velocity');
const velVal = document.getElementById('vel-val');
const fireBtn = document.getElementById('fire');
const restartBtn = document.getElementById('restart');
const windToggle = document.getElementById('wind-variable');

const TANK_RADIUS = 34;

const S = {
  // menu | playerAim | inFlight | cpuTurn (turn mode) | continuous (continuous mode) | gameOver
  phase: 'menu',
  mode: null, // 'turn' | 'continuous'
  player: { x: 0, z: 0, hp: 100, facing: 0 },
  cpu: { x: 0, z: 0, hp: 100, facing: 0 },
  // One live shot per shooter; continuous mode allows two in flight at once.
  shots: new Map(),
  wind: null, // { angle, strength } — strength kept hidden from the player
};

// New wind on every fresh game: random bearing, strength 25–80 units/s².
// In variable mode the wind becomes a gusting wind: the bearing and
// strength drift toward fresh random targets every few seconds.
function newWind(variable) {
  S.wind = {
    angle: Math.random() * Math.PI * 2,
    strength: 25 + Math.random() * 55,
    variable: !!variable,
    gustT: 0,
    targetAngle: 0,
    targetStrength: 0,
  };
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

// Drop both tanks at random, but always on opposite sides of the field
// (mirror images through the center), each already aimed at the other.
function placeTanks() {
  const a = Math.random() * Math.PI * 2;
  const R = 520 + Math.random() * 120; // 520–640 units from center
  S.player.x = Math.cos(a) * R;
  S.player.z = Math.sin(a) * R;
  S.cpu.x = -S.player.x;
  S.cpu.z = -S.player.z;
  S.player.facing = Math.atan2(
    S.cpu.z - S.player.z,
    S.cpu.x - S.player.x
  );
  S.cpu.facing = S.player.facing + Math.PI;
}

// Keep the direction slider in sync with the player's facing.
function syncDirectionSlider() {
  const deg = Math.round(
    ((S.player.facing * 180) / Math.PI + 360) % 360
  );
  directionInput.value = String(deg);
  directionVal.textContent = deg + '\u00B0';
}

placeTanks();
syncDirectionSlider();
scene3d.addTank(S.player, S.player.x, S.player.z, 0x2dd4bf);
scene3d.addTank(S.cpu, S.cpu.x, S.cpu.z, 0xf56565);
scene3d.setTankTransform(S.player);
scene3d.setTankTransform(S.cpu);

function setStatus(txt) {
  statusEl.textContent = txt;
}

function updateHUD() {
  hpEls.player.style.width = Math.max(0, S.player.hp) + '%';
  hpEls.cpu.style.width = Math.max(0, S.cpu.hp) + '%';
}

// Direction slider: yaw the player's turret live, 0–359° in world
// (x, z) convention to match the bearing used at launch time.
directionInput.addEventListener('input', () => {
  directionVal.textContent = directionInput.value + '\u00B0';
  const bearing = (+directionInput.value * Math.PI) / 180;
  S.player.facing = bearing;
  scene3d.setTankTransform(S.player);
});

angleInput.addEventListener('input', () => {
  angleVal.textContent = angleInput.value + '\u00B0';
  // Live-preview the barrel pitch as the slider moves (player's tank only).
  scene3d.setTankElevation(S.player, +angleInput.value);
});
velInput.addEventListener('input', () => {
  velVal.textContent = velInput.value;
});

fireBtn.addEventListener('click', () => {
  if (fireBtn.disabled || S.shots.has(S.player)) return;
  const bearing = (+directionInput.value * Math.PI) / 180;
  fire(S.player, bearing, +angleInput.value, +velInput.value);
});

restartBtn.addEventListener('click', showModeSelect);

function fire(shooter, bearing, elevation, speed) {
  const target = shooter === S.player ? S.cpu : S.player;
  audio.fire();
  S.shots.set(shooter, {
    proj: Physics.launch(shooter, bearing, elevation, speed),
    target,
  });
  scene3d.setTrace(null, shooter);
  if (shooter === S.player) {
    fireBtn.disabled = true;
    if (S.mode === 'turn') S.phase = 'inFlight';
  }
  setStatus(shooter === S.player ? 'Shot away!' : 'CPU fires...');
}

function directHit(p, t) {
  const d = Math.hypot(p.pos.x - t.x, p.pos.z - t.z);
  return d <= TANK_RADIUS && p.pos.y <= 45;
}

function finishShot(shooter) {
  const { proj, target } = S.shots.get(shooter);
  S.shots.delete(shooter);
  scene3d.setTrace(proj.points, shooter); // persistent trace of the shot
  const dist = Physics.groundDist(proj, target);

  if (directHit(proj, target)) {
    scene3d.explode(proj.pos.x, proj.pos.z, 4);
    audio.explosion(true);
    target.hp = 0;
    updateHUD();
    scene3d.removeTank(target);
    if (shooter === S.player) {
      setStatus('DIRECT HIT! CPU destroyed!');
      endGame(true);
    } else {
      setStatus('The CPU scored a direct hit on you!');
      endGame(false);
    }
    return;
  }

  const dmg = Physics.splashDamage(dist);
  scene3d.explode(proj.pos.x, proj.pos.z, 2);
  if (dmg > 0) {
    audio.explosion(false);
    target.hp -= dmg;
    updateHUD();
    if (target.hp <= 0) {
      scene3d.removeTank(target);
      if (shooter === S.player) {
        setStatus(`Splash damage: -${dmg}. CPU destroyed!`);
        endGame(true);
      } else {
        setStatus(`Splash damage: -${dmg}. You were destroyed!`);
        endGame(false);
      }
      return;
    }
    setStatus(
      `Splash damage: -${dmg} to ${
        shooter === S.player ? 'the CPU' : 'you'
      }!`
    );
    // A non-fatal splash on the CPU still ends the player's turn in turn
    // mode; in continuous mode it simply re-arms FIRE so the player can
    // shoot again right away.
    if (shooter === S.player) {
      if (S.mode === 'turn') cpuTurn();
      else fireBtn.disabled = false;
    } else if (S.mode === 'turn') {
      // The CPU's non-fatal splash on the player still ends the CPU's
      // turn so control returns to the player.
      nextPlayerTurn();
    }
  } else {
    audio.impact();
    if (shooter === S.player) {
      if (S.mode === 'turn') {
        setStatus('Missed! CPU returning fire...');
        cpuTurn();
      } else {
        fireBtn.disabled = false;
        setStatus('Missed! You can fire again.');
      }
    } else {
      setStatus('You dodged the shot!');
      if (S.mode === 'turn') nextPlayerTurn();
    }
  }
}

function nextPlayerTurn() {
  S.phase = 'playerAim';
  fireBtn.disabled = false;
  setStatus('Your turn \u2014 aim with the sliders, then FIRE');
}

function cpuTurn() {
  S.phase = 'cpuTurn';
  const shot = AI.computeShot(S.cpu, S.player, S.wind);
  S.cpu.facing = shot.bearing;
  scene3d.setTankTransform(S.cpu);
  setTimeout(() => {
    if (S.phase !== 'cpuTurn') return;
    fire(S.cpu, shot.bearing, shot.elevation, shot.speed);
  }, 900);
}

function endGame(playerWon) {
  S.phase = 'gameOver';
  if (cpuTimer) {
    clearTimeout(cpuTimer);
    cpuTimer = null;
  }
  S.shots.clear();
  setTimeout(() => {
    overlayText.textContent = playerWon ? 'VICTORY!' : 'DEFEATED';
    overlayText.className = playerWon ? 'win' : 'lose';
    overlay.classList.remove('hidden');
    if (playerWon) burst();
  }, 700);
}

// CPU auto-fire cooldown for continuous mode.
let cpuTimer = null;

function scheduleCpuFire() {
  if (cpuTimer) clearTimeout(cpuTimer);
  cpuTimer = setTimeout(() => {
    if (S.phase !== 'continuous') return;
    if (!S.shots.has(S.cpu)) {
      const shot = AI.computeShot(S.cpu, S.player, S.wind);
      S.cpu.facing = shot.bearing;
      scene3d.setTankTransform(S.cpu);
      fire(S.cpu, shot.bearing, shot.elevation, shot.speed);
    }
    if (S.phase === 'continuous') scheduleCpuFire();
  }, 2400 + Math.random() * 2200);
}

function showModeSelect() {
  S.mode = null;
  S.phase = 'menu';
  if (cpuTimer) {
    clearTimeout(cpuTimer);
    cpuTimer = null;
  }
  S.shots.clear();
  fireBtn.disabled = true;
  overlay.classList.add('hidden');
  modeOverlay.classList.remove('hidden');
  setStatus('Pick a mode to start');
}

function startGame(mode) {
  S.mode = mode;
  modeOverlay.classList.add('hidden');
  newWind(windToggle.checked);
  S.player.hp = 100;
  S.cpu.hp = 100;
  placeTanks();
  syncDirectionSlider();
  // A tank destroyed in a previous game was removed from the scene; rebuild
  // it so fresh games always start with both tanks on the field.
  if (!scene3d.tankMeshes.has(S.player)) {
    scene3d.addTank(S.player, S.player.x, S.player.z, 0x2dd4bf);
  } else {
    scene3d.setTankTransform(S.player);
  }
  if (!scene3d.tankMeshes.has(S.cpu)) {
    scene3d.addTank(S.cpu, S.cpu.x, S.cpu.z, 0xf56565);
  } else {
    scene3d.setTankTransform(S.cpu);
  }
  scene3d.setTrace(null, S.player);
  scene3d.setTrace(null, S.cpu);
  fireBtn.disabled = false;
  updateHUD();
  if (mode === 'continuous') {
    S.phase = 'continuous';
    setStatus('Continuous mode — fire whenever you are!');
    scheduleCpuFire();
  } else {
    S.phase = 'playerAim';
    setStatus('Turn-based — aim with the sliders, then FIRE');
  }
}

// --- main loop ---
let last = null;
function frame(ts) {
  const dt = Math.min(
    0.05,
    last === null ? 0.016 : (ts - last) / 1000
  );
  last = ts;

  // Variable wind gusting: advance the wind, then mirror it on screen.
  updateWind(dt);
  if (S.wind) {
    scene3d.setWindIndicator(
      S.wind.angle,
      S.wind.strength,
      S.wind.variable,
      ts / 1000
    );
  }

  for (const shooter of [S.player, S.cpu]) {
    const shot = S.shots.get(shooter);
    if (shot && !shot.proj.done) {
      Physics.step(shot.proj, dt, S.wind);
      if (shot.proj.done || directHit(shot.proj, shot.target)) {
        finishShot(shooter);
      }
    }
    scene3d.updateProjectile(shot, shooter);
  }
  scene3d.render(dt);
  requestAnimationFrame(frame);
}

function onResize() {
  const w = stage.clientWidth;
  scene3d.resize(w, Math.round(w * 0.75));
}
window.addEventListener('resize', onResize);

onResize();
updateHUD();
document
  .getElementById('btn-turn')
  .addEventListener('click', () => startGame('turn'));
document
  .getElementById('btn-continuous')
  .addEventListener('click', () => startGame('continuous'));
showModeSelect();
requestAnimationFrame(frame);
// Debug handle for browser-side testing
window.__game = { S, scene3d, audio };
