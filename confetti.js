// confetti.js — lightweight victory confetti burst (no dependencies).
// The canvas overlays the gameplay stage (#stage) above the victory/defeat
// overlay (z-index 25 > 20), so the celebration stays bright and in the
// foreground on the win screen. It never blocks input.

const COLORS = ['#34d399', '#4fd1c5', '#fbbf24', '#fb923c', '#f56565', '#60a5fa', '#e2e8f0'];
const GRAVITY = 900;      // px/s²
const DRAG = 0.995;       // per-frame velocity damping
const LIFE_MS = 4200;     // particle lifetime

let stage = null;
let canvas = null;
let ctx = null;
let particles = [];
let running = false;
let lastTime = 0;

function ensureCanvas() {
  if (canvas) return;
  stage = document.getElementById('stage');
  canvas = document.createElement('canvas');
  canvas.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:25;';
  stage.appendChild(canvas);
  ctx = canvas.getContext('2d');
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(stage.clientWidth * dpr);
  canvas.height = Math.floor(stage.clientHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function spawn() {
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  // Two side cannons at the vertical middle of the screen edges: pieces arc
  // up past the top of the screen, then cascade down to the bottom. Launch
  // speed scales with screen height so the arc always clears the top.
  for (let i = 0; i < 180; i++) {
    const fromLeft = i % 2 === 0;
    const rise = h * 0.55 + Math.random() * h * 0.25;
    particles.push({
      x: fromLeft
        ? w * 0.03 + Math.random() * w * 0.05
        : w * 0.97 - Math.random() * w * 0.05,
      y: h * (0.45 + Math.random() * 0.1),
      vx: (fromLeft ? 1 : -1) * (120 + Math.random() * 380),
      // 1.15 boost covers the losses to air drag so the arc reaches the top.
      vy: -Math.sqrt(2 * GRAVITY * rise) * 1.15,
      w: 6 + Math.random() * 6,
      h: 4 + Math.random() * 4,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 10,
      color: COLORS[(Math.random() * COLORS.length) | 0],
      born: performance.now(),
    });
  }
}

function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  ctx.clearRect(0, 0, stage.clientWidth, stage.clientHeight);

  const alive = [];
  for (const p of particles) {
    const age = now - p.born;
    if (age > LIFE_MS) continue;
    p.vy += GRAVITY * dt;
    p.vx *= DRAG;
    p.vy *= DRAG;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.vrot * dt;
    // Cull pieces that have cascaded past the bottom edge.
    if (p.y > stage.clientHeight + 30) continue;
    // Fade out over the last second of life.
    const alpha = age > LIFE_MS - 1000 ? (LIFE_MS - age) / 1000 : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    ctx.restore();
    alive.push(p);
  }
  particles = alive;

  if (particles.length > 0) {
    requestAnimationFrame(frame);
  } else {
    running = false;
    ctx.clearRect(0, 0, stage.clientWidth, stage.clientHeight);
  }
}

// Fire a burst. Safe to call repeatedly: restarts cleanly if already running.
export function burst() {
  ensureCanvas();
  resize();
  particles = [];
  if (!running) {
    running = true;
    lastTime = performance.now();
    spawn();
    requestAnimationFrame(frame);
  } else {
    spawn();
  }
}

// Keep the canvas matched to the stage if the window resizes mid-burst.
window.addEventListener('resize', () => {
  if (canvas) resize();
});