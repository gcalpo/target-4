// confetti.js — lightweight victory confetti burst (no dependencies).
// The canvas overlays the gameplay stage (#stage), so the celebration is
// centered over the game window. It never blocks input.

const COLORS = ['#34d399', '#4fd1c5', '#fbbf24', '#fb923c', '#f56565', '#60a5fa', '#e2e8f0'];
const GRAVITY = 900;      // px/s²
const DRAG = 0.995;       // per-frame velocity damping
const LIFE_MS = 3500;     // particle lifetime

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
    'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5;';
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
  for (let i = 0; i < 180; i++) {
    const fromLeft = i % 2 === 0;
    particles.push({
      // Two side cannons angled inward, near the bottom corners.
      x: fromLeft ? w * 0.1 + Math.random() * w * 0.1 : w * 0.9 - Math.random() * w * 0.1,
      y: h * (0.55 + Math.random() * 0.2),
      vx: (fromLeft ? 1 : -1) * (250 + Math.random() * 450),
      vy: -(500 + Math.random() * 450),
      w: 6 + Math.random() * 6,
      h: 4 + Math.random() * 4,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 10,
      color: COLORS[(Math.random() * COLORS.length) | 0],
      born: performance.now(),
    });
  }
  // A handful of center burst pieces.
  for (let i = 0; i < 30; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 200 + Math.random() * 350;
    particles.push({
      x: w * 0.5,
      y: h * 0.4,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - 300,
      w: 5 + Math.random() * 5,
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