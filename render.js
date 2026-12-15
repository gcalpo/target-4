// render.js — 3D scene: field, tanks, projectiles, explosions

import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';

// Rounded-rect path helper for the tank cards' canvas drawing (falls back
// to a plain rect where roundRect is unavailable).
function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

// Radial-gradient flare texture for the projectile glow sprites: a bright
// core melting out to full transparency. Drawn once and shared by every
// flare — each sprite material's color tints it per tank (white for the
// hot core).
function makeGlowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(
    size / 2, size / 2, 0,
    size / 2, size / 2, size / 2
  );
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.2, 'rgba(255,255,255,0.65)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

// Charred blast-scar texture: every shell landing drapes one of these dark,
// irregular decals on the ground — pure eye candy, the terrain is never
// deformed. Drawn once and shared by every scar; each impact mesh gets its
// own random spin so the ragged edge never repeats the same silhouette.
function makeScorchTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;

  // Base char: near-black core held at full strength well past halfway, so
  // the scar reads as a dark burn even over the dim green ground.
  const base = ctx.createRadialGradient(c, c, 0, c, c, c);
  base.addColorStop(0, 'rgba(8,6,4,1)');
  base.addColorStop(0.5, 'rgba(14,10,7,0.96)');
  base.addColorStop(0.75, 'rgba(22,16,10,0.8)');
  base.addColorStop(1, 'rgba(28,20,13,0)');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  // Charred blobs: darker irregular patches scattered around the centre so
  // the burn reads as broken and organic rather than a perfect disc.
  ctx.fillStyle = 'rgba(5,4,3,0.6)';
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = Math.pow(Math.random(), 0.6) * c * 0.72;
    const r = (0.06 + Math.random() * 0.16) * size;
    ctx.beginPath();
    ctx.ellipse(
      c + Math.cos(a) * d, c + Math.sin(a) * d,
      r, r * (0.6 + Math.random() * 0.7), a, 0, Math.PI * 2
    );
    ctx.fill();
  }

  // Nibbled rim: softly erase random bites out of the edge so the outline
  // is ragged, then mask everything with a radial alpha falloff so the
  // scar still melts into the ground at its outer boundary.
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = c * (0.7 + Math.random() * 0.26);
    const r = (0.08 + Math.random() * 0.18) * size;
    const bx = c + Math.cos(a) * d;
    const by = c + Math.sin(a) * d;
    const bite = ctx.createRadialGradient(bx, by, 0, bx, by, r);
    bite.addColorStop(0, 'rgba(0,0,0,0.9)');
    bite.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bite;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const mask = ctx.createRadialGradient(c, c, 0, c, c, c);
  mask.addColorStop(0, 'rgba(0,0,0,1)');
  mask.addColorStop(0.8, 'rgba(0,0,0,1)');
  mask.addColorStop(1, 'rgba(0,0,0,0)');
  // destination-in keeps whatever the bites left and fades it out toward
  // the rim — the scar melts into the ground instead of ending on a hard
  // circle.
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';

  return new THREE.CanvasTexture(canvas);
}

// How many blast scars the field keeps before the oldest ones are retired —
// a long continuous battle would otherwise carpet the ground and pile up
// transparent draws.
const MAX_SCORCH_MARKS = 80;

// Aim-indicator tuning: the graphic meshes (arrow lance, protractor tubes,
// power bar) peak at this opacity rather than fully solid, so the terrain
// stays visible through them. The numeric labels keep full opacity and carry
// a drop shadow (drawLabelNumber) to stay legible over busy ground.
const AIM_GRAPHIC_ALPHA = 0.5;

// Paint a numeric indicator label on its sprite canvas: centered text with a
// soft drop shadow beneath it so the number reads against bright or textured
// terrain. Resets the shadow state afterwards so nothing else inherits it.
function drawLabelNumber(ctx, text, w, h, size) {
  ctx.clearRect(0, 0, w, h);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = `bold ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(text, w / 2, h / 2 + 1);
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

export class Scene3D {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070b14);
    this.scene.fog = new THREE.Fog(0x070b14, 1400, 3000);

    // Battlefield scale factor (map-size picker); everything below that has
    // an extent is rebuilt from it by setFieldScale()/setTerrain().
    this.fieldScale = 1;

    this.camera = new THREE.PerspectiveCamera(50, 1, 1, 5000);
    this.camera.position.set(-120, 820, 1080);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.06;
    this.controls.minDistance = 400;
    this.controls.maxDistance = 2800;
    this.controls.enablePan = false;
    this.controls.target.set(0, 0, 0);

    // --- lights ---
    this.scene.add(new THREE.AmbientLight(0x8899bb, 0.75));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(400, 700, 250);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, {
      left: -600, right: 600, top: 600, bottom: -600, near: 100, far: 2200,
    });
    this.scene.add(sun);
    this.sun = sun;

    // --- ground ---
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(1400, 1400),
      new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.95 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.ground = ground;
    this.scene.add(ground);

    const grid = this.makeGrid(null);
    this.grid = grid;
    this.scene.add(grid);

    // Terrain height sampler; null = flat land (the historic behavior).
    this.heightFn = null;

    // --- per-shot objects: the shell + in-flight trail live in shotVisuals,
    // keyed by the shot object (a tank can have several shells in the air at
    // once under the load-delay rule); the persistent landed trace lives in
    // traceVisuals, one per shooter, redrawn on every landing ---
    this.shotVisuals = new Map();
    this.traceVisuals = new Map();

    // Scene time, advanced in render(dt): drives the projectile flare
    // pulsing, so every in-flight shell animates off one clock.
    this.clock = 0;
    // One shared radial-gradient texture for every projectile flare sprite.
    this.glowTexture = makeGlowTexture();

    // Blast scars: one shared charred texture + unlit material for every
    // landing decal (unlit so the scorch stays dark at any sun angle); the
    // mesh geometry is per-impact because each disc is draped on the terrain.
    this.scorchTexture = makeScorchTexture();
    this.scorchMaterial = new THREE.MeshBasicMaterial({
      map: this.scorchTexture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.scorchMarks = [];

    this.tankMeshes = new Map();
    this.explosions = [];
    this.wreckage = []; // tumbling debris thrown by destroyed tanks
    this.raycaster = new THREE.Raycaster();
    this._v2 = new THREE.Vector2();
  }

  // Scale the whole battlefield for the chosen map size: camera framing,
  // fog, orbit limits, sun shadow frustum, and the ground/grid extents all
  // follow (the meshes themselves are rebuilt by setTerrain() at the new
  // scale). Tanks, physics, and terrain features stay fixed-size — only the
  // space between them grows.
  setFieldScale(s) {
    this.fieldScale = s;
    this.camera.position.set(-120 * s, 820 * s, 1080 * s);
    this.camera.far = 5000 * s;
    this.camera.updateProjectionMatrix();
    this.scene.fog.near = 1400 * s;
    this.scene.fog.far = 3000 * s;
    this.controls.maxDistance = 2800 * s; // minDistance stays tank-scale
    this.sun.position.set(400 * s, 700 * s, 250 * s);
    const b = 600 * s;
    Object.assign(this.sun.shadow.camera, {
      left: -b, right: b, top: b, bottom: -b, near: 100 * s, far: 2200 * s,
    });
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  // Subdivided grid lines draped over the terrain (replaces the old flat
  // GridHelper, whose long straight chords would cut through hills).
  makeGrid(heightFn) {
    const HALF = 700 * (this.fieldScale || 1);
    const STEP = 50; // spacing between grid lines
    const SAMPLE = 25; // sample spacing along each line
    const y = (x, z) => (heightFn ? heightFn(x, z) : 0) + 0.5;
    const pos = [];
    for (let i = 0; i <= 2 * HALF; i += STEP) {
      const c = -HALF + i;
      for (let s = -HALF; s < HALF; s += SAMPLE) {
        pos.push(s, y(s, c), c, s + SAMPLE, y(s + SAMPLE, c), c); // along x
        pos.push(c, y(c, s), s, c, y(c, s + SAMPLE), s + SAMPLE); // along z
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0x2f6f4f,
      transparent: true,
      opacity: 0.35,
    });
    return new THREE.LineSegments(geo, mat);
  }

  // Altitude → ground color: green in the lowlands, brown on the mid
  // slopes, snow white on the high peaks.
  static COLOR_STOPS = [
    [-240, 0x052e16], // near-black green in the deepest lowlands
    [-170, 0x14532d], // deep green lowlands
    [-20, 0x15803d], // green
    [50, 0x6d5138], // earthy brown mid slopes (muted, not red)
    [110, 0x8c6f4e], // lighter tan-brown up high
    [150, 0xfafaf9], // snow white peaks
  ];

  static terrainColorAt(h, out) {
    const stops = Scene3D.COLOR_STOPS;
    if (h <= stops[0][0]) return out.setHex(stops[0][1]);
    const last = stops[stops.length - 1];
    if (h >= last[0]) return out.setHex(last[1]);
    for (let i = 0; i < stops.length - 1; i++) {
      const [h0, c0] = stops[i];
      const [h1, c1] = stops[i + 1];
      if (h <= h1) {
        const t = (h - h0) / (h1 - h0);
        out.setHex(c0).lerp(new THREE.Color(c1), t);
        return out;
      }
    }
    return out.setHex(last[1]);
  }

  // Reshape the battlefield: displace the ground mesh with the height
  // sampler, tint it by altitude, drape the grid over it, and remember it
  // so tanks and explosions sit on the surface. Pass null for flat land.
  setTerrain(heightFn) {
    this.heightFn = heightFn || null;
    // The old field's blast scars belong to the old terrain — wipe them.
    // Only the draped geometry dies; the shared texture/material survive.
    for (const m of this.scorchMarks) {
      this.scene.remove(m);
      m.geometry.dispose();
    }
    this.scorchMarks.length = 0;
    const s = this.fieldScale || 1;
    // Segments scale with the size so terrain detail per world unit stays
    // the same on bigger maps.
    const geo = new THREE.PlaneGeometry(
      1400 * s, 1400 * s, Math.round(96 * s), Math.round(96 * s)
    );
    geo.rotateX(-Math.PI / 2);
    let colored = false;
    if (this.heightFn) {
      const pos = geo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const c = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const y = this.heightFn(pos.getX(i), pos.getZ(i));
        pos.setY(i, y);
        Scene3D.terrainColorAt(y, c);
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      pos.needsUpdate = true;
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      colored = true;
    }
    this.ground.geometry.dispose();
    this.ground.geometry = geo;
    this.ground.rotation.set(0, 0, 0);
    this.ground.material.dispose();
    this.ground.material = new THREE.MeshStandardMaterial({
      color: colored ? 0xffffff : 0x14532d,
      vertexColors: colored,
      roughness: 0.95,
    });
    this.scene.remove(this.grid);
    this.grid.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    this.grid = this.makeGrid(this.heightFn);
    this.scene.add(this.grid);
    // Re-seat the flagpole on the new terrain at the field centre.
    if (this.flag) this.flag.position.y = this.heightFn ? this.heightFn(0, 0) : 0;
  }

  // --- tanks: static hull + independently rotating turret ---
  // The hull wears the team color (or the seat color when teams are off);
  // the turret carries the tank's individual seat color; the barrel and
  // tracks stay black.
  makeTank(individualColor, teamColor) {
    const g = new THREE.Group();          // whole tank, placed on the field
    const hullGroup = new THREE.Group();  // hull + tracks (never rotates)
    const turretPivot = new THREE.Group(); // aims independently

    const teamMat = new THREE.MeshStandardMaterial({
      color: teamColor, roughness: 0.55, metalness: 0.35,
    });
    const seatMat = new THREE.MeshStandardMaterial({
      color: individualColor, roughness: 0.55, metalness: 0.35,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.9 });

    const hull = new THREE.Mesh(new THREE.BoxGeometry(58, 16, 40), teamMat);
    hull.position.y = 14;
    const trackGeo = new THREE.BoxGeometry(64, 12, 14);
    const t1 = new THREE.Mesh(trackGeo, dark);
    t1.position.set(0, 7, 22);
    const t2 = new THREE.Mesh(trackGeo, dark);
    t2.position.set(0, 7, -22);

    // Turret sits on top of the hull; everything inside rotates together.
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(15, 17, 12, 24), seatMat);
    turret.position.y = 3;
    // Barrel lives in its own pivot so elevation (pitch) can be driven
    // independently of the hull/turret yaw, in near real-time.
    const barrelPivot = new THREE.Group();
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 3.5, 44, 16), dark);
    barrel.rotation.z = Math.PI / 2;
    barrel.position.set(28, 4, 0);
    barrelPivot.add(barrel);
    turretPivot.add(turret, barrelPivot);

    for (const m of [hull, t1, t2, turret, barrel]) m.castShadow = true;
    hullGroup.add(hull, t1, t2);
    turretPivot.position.set(2, 24, 0);
    g.add(hullGroup, turretPivot);
    return { group: g, turret: turretPivot, barrelPivot };
  }

  addTank(tank, x, z, colorHex, teamHex = colorHex) {
    const { group, turret, barrelPivot } = this.makeTank(colorHex, teamHex);
    group.position.set(x, 0, z);
    this.scene.add(group);

    // Floating name/health card: a camera-facing sprite hovering above the
    // tank, redrawn whenever its HP changes. It lives in the scene rather
    // than the tank group so removal can dispose its texture without
    // touching the geometry shared by all sprites.
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 88;
    const texture = new THREE.CanvasTexture(canvas);
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
      })
    );
    sprite.scale.set(130, 44.7, 1);
    const y = this.heightFn ? this.heightFn(x, z) : 0;
    sprite.position.set(x, y + 82, z);
    this.scene.add(sprite);

    this.tankMeshes.set(tank, {
      group,
      turret,
      barrelPivot,
      colorHex,
      teamHex,
      card: { canvas, ctx: canvas.getContext('2d'), texture, sprite },
    });
    this.refreshCard(tank);
    return group;
  }

  // Redraw a tank's floating name/health card from its live state. The
  // panel stays dark; the lifebar carries the team color when teams are on
  // (otherwise the tank's own color), with the same two-tone gradient the
  // HUD bars use (base → 35% brightened).
  refreshCard(tank) {
    const entry = this.tankMeshes.get(tank);
    if (!entry || !entry.card) return;
    const { ctx, texture } = entry.card;
    const W = 256;
    const H = 88;
    const hp = Math.max(0, Math.round(tank.hp));
    const pct = Math.max(0, Math.min(100, tank.hp)) / 100;
    const c = entry.teamHex ?? entry.colorHex;
    const r = (c >> 16) & 255;
    const g = (c >> 8) & 255;
    const b = c & 255;
    const lift = (v) => Math.round(v + (255 - v) * 0.35);
    ctx.clearRect(0, 0, W, H);
    // Dark panel
    roundedRect(ctx, 4, 4, W - 8, H - 8, 16);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.stroke();
    // Name + HP number
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 28px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.fillText(tank.name || 'YOU', 18, 30);
    ctx.textAlign = 'right';
    ctx.fillText(String(hp), W - 18, 30);
    // Lifebar: team color (or seat color when teams are off), two-tone like the HUD
    roundedRect(ctx, 18, 52, W - 36, 18, 9);
    ctx.fillStyle = '#1e293b';
    ctx.fill();
    if (pct > 0) {
      const w = Math.max(14, (W - 36) * pct);
      const grad = ctx.createLinearGradient(18, 0, 18 + w, 0);
      grad.addColorStop(0, `rgb(${r}, ${g}, ${b})`);
      grad.addColorStop(1, `rgb(${lift(r)}, ${lift(g)}, ${lift(b)})`);
      roundedRect(ctx, 18, 52, w, 18, 9);
      ctx.fillStyle = grad;
      ctx.fill();
    }
    texture.needsUpdate = true;
  }

  // Fade a tank's floating name/HP card in or out (opacity 0..1) — used to duck
  // the "You" card out of the way while the player adjusts aim/angle/velocity.
  // Only the material opacity is touched; setCardsVisible() still owns the
  // on/off gate for preview vs. battle, so a hidden card stays hidden here.
  setCardOpacity(tank, opacity) {
    const entry = this.tankMeshes.get(tank);
    if (!entry || !entry.card) return;
    entry.card.sprite.material.opacity = opacity;
  }

  setTankTransform(tank) {
    const entry = this.tankMeshes.get(tank);
    if (!entry) return;
    const y = this.heightFn ? this.heightFn(tank.x, tank.z) : 0;
    entry.group.position.set(tank.x, y, tank.z);
    entry.turret.rotation.y = -tank.facing;
    if (entry.card) entry.card.sprite.position.set(tank.x, y + 82, tank.z);
  }

  // Remove a tank from the field entirely (once destroyed), freeing GPU
  // memory. All tank mutators already tolerate missing entries. A destroyed
  // tank leaves no ballistic trail behind: its trace is dropped here too, so
  // dead tanks stop drawing arcs on the field. (Any shells it still had in
  // flight are dropped by the caller — destroyTank/clearShots.)
  removeTank(tank) {
    const trace = this.traceVisuals.get(tank);
    if (trace) {
      this.scene.remove(trace);
      trace.geometry.dispose();
      trace.material.dispose();
      this.traceVisuals.delete(tank);
    }
    const entry = this.tankMeshes.get(tank);
    if (!entry) return;
    this.scene.remove(entry.group);
    if (entry.card) {
      // Sprite geometry is shared across all sprites — dispose only this
      // card's own material and texture.
      this.scene.remove(entry.card.sprite);
      entry.card.sprite.material.dispose();
      entry.card.texture.dispose();
    }
    if (entry.aimArrow) {
      // Ground lance + its camera-facing direction label, both scene-level.
      this.scene.remove(entry.aimArrow.mesh, entry.aimArrow.label);
      entry.aimArrow.mesh.geometry.dispose();
      entry.aimArrow.mesh.material.dispose();
      entry.aimArrow.label.material.dispose();
      entry.aimArrow.texture.dispose();
    }
    if (entry.powerBar) {
      this.scene.remove(entry.powerBar.group);
      entry.powerBar.track.geometry.dispose();
      entry.powerBar.track.material.dispose();
      entry.powerBar.fill.geometry.dispose();
      entry.powerBar.fill.material.dispose();
      // Velocity label: a sprite inside the group — dispose its material and
      // texture; its geometry is the shared sprite geometry, not ours to free.
      entry.powerBar.label.material.dispose();
      entry.powerBar.texture.dispose();
    }
    if (entry.aimArc) {
      // The arc's angle label is a sprite nested in the turret group; free its
      // material and texture here (the traverse below frees the baseline, arc,
      // and tick tube meshes).
      entry.aimArc.label.material.dispose();
      entry.aimArc.texture.dispose();
    }
    // Everything parented to the tank group (hull, turret, barrel, and the
    // elevation arc's lines) is disposed here. Sprite geometry is shared across
    // the whole scene, so sprites are skipped — their owners dispose materials.
    entry.group.traverse((o) => {
      if (o.geometry && !o.isSprite) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    this.tankMeshes.delete(tank);
  }

  // Pitch the barrel to match an elevation angle (degrees), for live preview.
  setTankElevation(tank, degrees) {
    const entry = this.tankMeshes.get(tank);
    if (!entry || !entry.barrelPivot) return;
    entry.barrelPivot.rotation.z = THREE.MathUtils.degToRad(degrees);
  }

  // --- 3D aim indicators: graphical cues anchored to a tank, shown while the
  // player drives it with the keyboard (opacity driven by main.js, like the
  // label). Each is built lazily on first use and tinted with the tank's color.
  //   setAimArrow  — a flat lance lying on the terrain, pointing where the
  //                  turret faces (sweeps as you turn).
  //   setAimArc    — a protractor arc + baseline + end tick in the vertical
  //                  firing plane, showing how steep the barrel is pitched.
  //   setPowerBar  — a floating power bar whose fill grows with velocity.

  // Ground aim arrow: a shaft + head laid over the terrain along the aim
  // bearing, with the numeric direction floated just above it. Vertices are
  // rewritten in place each update (no per-frame alloc); the terrain is sampled
  // per vertex so the lance drapes over hills. The label is a scene-level
  // camera-facing sprite.
  setAimArrow(tank, opacity, dirDeg) {
    const entry = this.tankMeshes.get(tank);
    if (!entry) return;
    if (opacity <= 0.02) {
      if (entry.aimArrow) entry.aimArrow.mesh.visible = false;
      return;
    }
    if (!entry.aimArrow) {
      // 3 triangles (shaft quad + head triangle), non-indexed = 9 verts.
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(27), 3));
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          color: entry.colorHex,
          transparent: true,
          opacity: 1,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      mesh.frustumCulled = false;
      // Direction number on a camera-facing sprite, floated above the arrow.
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 64;
      const texture = new THREE.CanvasTexture(canvas);
      const label = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false })
      );
      label.scale.set(52, 26, 1);
      this.scene.add(mesh, label);
      entry.aimArrow = { mesh, label, ctx: canvas.getContext('2d'), texture };
    }
    const a = entry.aimArrow;
    a.mesh.visible = true;
    a.mesh.material.opacity = AIM_GRAPHIC_ALPHA * opacity;
    a.label.visible = true;
    a.label.material.opacity = opacity;
    const rad = (dirDeg * Math.PI) / 180;
    const ax = Math.cos(rad); // aim direction (world x,z)
    const az = Math.sin(rad);
    const px = -az; // perpendicular (left of the aim)
    const pz = ax;
    // Local template: [distance along aim, offset across aim] for each vertex.
    const B = 46; // base offset from the tank centre (clears the hull)
    const T = 150; // tip distance
    const NECK = 118; // where the head begins
    const HW = 7; // shaft half-width
    const HH = 20; // head half-width
    const P = [
      [B, -HW], [NECK, -HW], [NECK, HW], // shaft tri 1
      [B, -HW], [NECK, HW], [B, HW],     // shaft tri 2
      [NECK, -HH], [T, 0], [NECK, HH],   // head triangle
    ];
    const pos = a.mesh.geometry.attributes.position;
    const h = (x, z) => (this.heightFn ? this.heightFn(x, z) : 0) + 2.5;
    for (let i = 0; i < P.length; i++) {
      const along = P[i][0];
      const across = P[i][1];
      const x = tank.x + ax * along + px * across;
      const z = tank.z + az * along + pz * across;
      pos.setXYZ(i, x, h(x, z), z);
    }
    pos.needsUpdate = true;
    // Direction number floated just above the arrow's middle.
    const mid = (B + T) / 2;
    const lx = tank.x + ax * mid;
    const lz = tank.z + az * mid;
    a.label.position.set(lx, h(lx, lz) + 16, lz);
    const { ctx, texture } = a;
    drawLabelNumber(ctx, Math.round(dirDeg) + '\u00B0', 128, 64, 34);
    texture.needsUpdate = true;
  }

  // Elevation protractor in the vertical firing plane: a thick horizontal
  // baseline, a thick arc sweeping from 0° up to the current elevation, a thick
  // end tick, and the numeric angle printed just outside the arc's end. The
  // strokes are TubeGeometry meshes rather than THREE.Line — WebGL ignores a
  // line material's linewidth (it always rasterises at 1px), so tubes are what
  // actually read as bold strokes from any camera angle. Parented to the turret
  // so it yaws with the aim; the arc and tick tubes are rebuilt only when the
  // elevation changes, so idling and fading cost no allocations. The label is a
  // camera-facing sprite (it billboards even though its parent rotates).
  setAimArc(tank, opacity, elevDeg) {
    const entry = this.tankMeshes.get(tank);
    if (!entry || !entry.turret) return;
    if (opacity <= 0.02) {
      if (entry.aimArc) entry.aimArc.group.visible = false;
      return;
    }
    const elevKey = Math.round(elevDeg);
    if (!entry.aimArc) {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({
        color: entry.colorHex,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      });
      const R = 46; // protractor radius
      const TUBE = 3; // stroke thickness in world units (~barrel gauge)
      // Baseline: thick horizontal reference (0°) along +X, built once.
      const base = new THREE.Mesh(
        new THREE.TubeGeometry(
          new THREE.LineCurve3(new THREE.Vector3(6, 0, 0), new THREE.Vector3(R + 6, 0, 0)),
          1, TUBE, 8, false
        ),
        mat
      );
      // Angle number on a camera-facing sprite, parked just outside the arc end.
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 64;
      const texture = new THREE.CanvasTexture(canvas);
      const label = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false })
      );
      label.scale.set(52, 26, 1);
      g.add(base, label);
      g.position.set(0, 0, 0); // centred on the barrel's elevation pivot
      entry.turret.add(g);
      entry.aimArc = { group: g, mat, R, label, ctx: canvas.getContext('2d'), texture, arc: null, tick: null, builtKey: null };
    }
    const a = entry.aimArc;
    a.group.visible = true;
    a.mat.opacity = AIM_GRAPHIC_ALPHA * opacity;
    a.label.material.opacity = opacity;
    // Rebuild the arc + tick tubes only when the elevation actually changes.
    if (a.builtKey !== elevKey) {
      if (a.arc) { a.group.remove(a.arc); a.arc.geometry.dispose(); }
      if (a.tick) { a.group.remove(a.tick); a.tick.geometry.dispose(); }
      const elev = (elevKey * Math.PI) / 180;
      const SEG = 20;
      const pts = [];
      for (let i = 0; i <= SEG; i++) {
        const t = (elev * i) / SEG;
        pts.push(new THREE.Vector3(Math.cos(t) * a.R, Math.sin(t) * a.R, 0));
      }
      a.arc = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), SEG * 2, 3, 8, false),
        a.mat
      );
      a.group.add(a.arc);
      // End tick: a short radial stroke at the arc's end (R-8 → R+8).
      a.tick = new THREE.Mesh(
        new THREE.TubeGeometry(
          new THREE.LineCurve3(
            new THREE.Vector3(Math.cos(elev) * (a.R - 8), Math.sin(elev) * (a.R - 8), 0),
            new THREE.Vector3(Math.cos(elev) * (a.R + 8), Math.sin(elev) * (a.R + 8), 0)
          ),
          1, 3, 8, false
        ),
        a.mat
      );
      a.group.add(a.tick);
      a.builtKey = elevKey;
    }
    // Angle number just outside the arc's end, in the firing plane.
    const elev = (elevDeg * Math.PI) / 180;
    a.label.position.set(Math.cos(elev) * (a.R + 22), Math.sin(elev) * (a.R + 22), 0);
    const { ctx, texture } = a;
    drawLabelNumber(ctx, Math.round(elevDeg) + '\u00B0', 128, 64, 34);
    texture.needsUpdate = true;
  }

  // Velocity power gauge: a vertical bar standing beside the tank whose fill
  // grows upward from the base as power rises (200 → 1000), with the numeric
  // velocity printed beside its top end. The bar is a square-section column —
  // identical from every viewing angle, so it needs no billboarding — and it
  // stands fixed to the tank's right (world +X), so it stays beside the tank
  // no matter which way the viewer orbits. The fill is scaled in place (no
  // geometry rebuild); the base follows the terrain under the bar.
  setPowerBar(tank, opacity, vel) {
    const entry = this.tankMeshes.get(tank);
    if (!entry) return;
    if (opacity <= 0.02) {
      if (entry.powerBar) entry.powerBar.group.visible = false;
      return;
    }
    const H = 80; // bar height (world units)
    const D = 62; // how far beside the tank it stands (clears the tracks)
    if (!entry.powerBar) {
      const group = new THREE.Group();
      const track = new THREE.Mesh(
        new THREE.BoxGeometry(9, H, 9),
        new THREE.MeshBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.85, depthWrite: false })
      );
      // Fill geometry shifted so its local origin sits at the BOTTOM end,
      // letting scale.y grow the bar upward from a fixed base.
      const fillGeo = new THREE.BoxGeometry(7, H, 7);
      fillGeo.translate(0, H / 2, 0);
      const fill = new THREE.Mesh(fillGeo, new THREE.MeshBasicMaterial({ color: entry.colorHex, transparent: true, depthWrite: false }));
      fill.position.y = -H / 2;
      // Transparent objects blend back-to-front, sorted by each object's center
      // depth — and the fill's centre sits BELOW the track's whenever the bar
      // is partly filled, which would draw the dark track OVER the colour and
      // leave the bar looking dark until the fill reaches the very top. Pin
      // the fill after the track so the colour always reads on top.
      fill.renderOrder = 1;
      // Numeric readout on a camera-facing sprite, parked beside the top end.
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 56;
      const texture = new THREE.CanvasTexture(canvas);
      const label = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false })
      );
      label.scale.set(64, 22.4, 1);
      group.add(track, fill, label);
      this.scene.add(group);
      entry.powerBar = { group, track, fill, label, ctx: canvas.getContext('2d'), texture };
    }
    const pb = entry.powerBar;
    pb.group.visible = true;
    pb.track.material.opacity = AIM_GRAPHIC_ALPHA * opacity;
    pb.fill.material.opacity = AIM_GRAPHIC_ALPHA * opacity;
    pb.label.material.opacity = opacity;
    const pct = Math.max(0, Math.min(1, (vel - 200) / 800));
    pb.fill.scale.y = Math.max(0.001, pct);
    // Stand fixed to the tank's right along world +X — screen-right from the
    // default camera — so the bar keeps its place no matter which way the
    // viewer orbits the tank.
    const bx = tank.x + D;
    const bz = tank.z;
    const y = this.heightFn ? this.heightFn(bx, bz) : 0;
    // Base just above the ground; the column spans from there up to y+2+H.
    pb.group.position.set(bx, y + 2 + H / 2, bz);
    // Number beside the bar's top end, further along +X so it clears the column.
    pb.label.position.set(40, H / 2 - 10, 0);
    // Print the velocity number beside the bar.
    const { ctx, texture } = pb;
    drawLabelNumber(ctx, String(Math.round(vel)), 160, 56, 30);
    texture.needsUpdate = true;
  }

  // Wind flagpole at the field centre: a tall pole planted on the terrain
  // with a solid white flag that points downwind, sags toward the pole when
  // the air is calm, and flutters harder as the wind strengthens. The
  // flag's hoist edge is affixed along the pole — it never detaches. The
  // numeric strength is never shown — the flag is the tell.
  buildFlagpole() {
    const H = 220;
    const FLAG_L = 95;
    const FLAG_H = 55;
    this.flagLen = FLAG_L;

    const g = new THREE.Group();
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.55,
      metalness: 0.35,
    });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 4, H, 12), poleMat);
    pole.position.y = H / 2;
    pole.castShadow = true;
    const finial = new THREE.Mesh(new THREE.SphereGeometry(5, 12, 10), poleMat);
    finial.position.y = H;

    const flagGeo = new THREE.PlaneGeometry(FLAG_L, FLAG_H, 24, 10);
    flagGeo.translate(FLAG_L / 2, 0, 0); // hoist edge sits on the pole axis
    const flagMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.75,
      side: THREE.DoubleSide,
    });
    const flag = new THREE.Mesh(flagGeo, flagMat);
    flag.castShadow = true;
    flag.position.y = H - 8 - FLAG_H / 2; // top edge just below the finial
    g.add(pole, finial, flag);

    g.position.set(0, this.heightFn ? this.heightFn(0, 0) : 0, 0);
    this.scene.add(g);
    this.flag = g;
    this.flagGeo = flagGeo;
    this.flagBase = Float32Array.from(flagGeo.attributes.position.array);
  }

  // Drive the flag each frame from the live wind state: it yaws to point
  // downwind; in calm air the fabric folds toward the pole and sags (the
  // hoist edge stays affixed the whole way). Vertical cloth creases are
  // baked in at all times — deeper as the flag hangs limp — so the fabric
  // never reads as a flat board, even in dead calm. A traveling wave
  // ripples it harder in a gale; in variable (shifting) mode the drifting
  // gust bearing already animates the yaw, so no extra sway is needed.
  setWindIndicator(angle, strength, variable = false, t = 0) {
    if (!this.flag) this.buildFlagpole();
    const norm = Math.min(1, Math.max(0, (strength - 25) / 55));
    this.flag.rotation.y = -angle;
    const pos = this.flagGeo.attributes.position;
    const hang = 1 - norm;
    const xScale = 0.15 + 0.85 * norm; // limp flag collapses onto the pole
    const sag = hang * hang * 55; // heavy fabric droops at the free edge
    const speed = 4 + norm * 6; // heavy fabric ripples more slowly
    const flutter = strength > 0 ? 1.5 + norm * 8 : 0;
    for (let i = 0; i < pos.count; i++) {
      const bx = this.flagBase[i * 3];
      const by = this.flagBase[i * 3 + 1];
      const u = bx / this.flagLen; // 0 at the pole → 1 at the free edge
      // Static creases: phase varies with height so the folds lean and
      // interleave like real draped cloth.
      const fold = Math.sin(u * 9 + by * 0.14 + 1.7);
      const foldAmp = (0.6 + hang * 5.5) * u;
      const wave = strength > 0 ? Math.sin(u * 7 - t * speed + by * 0.05) : 0;
      pos.setX(i, bx * xScale);
      pos.setY(i, by - sag * u + fold * hang * 2 * u + wave * norm * 1.5 * u);
      pos.setZ(i, fold * foldAmp + wave * flutter * u);
    }
    pos.needsUpdate = true;
  }

  // Dashed team-split line draped over the terrain: during team play it
  // marks the boundary between the two halves — Team 0 spawns on the side
  // the split normal points into, Team 1 on the other. Pass a null bearing
  // (teams off) to remove it. The dashes scale with the map size so the
  // rhythm stays readable on bigger fields.
  setTeamLine(bearing) {
    if (this.teamLine) {
      this.scene.remove(this.teamLine);
      this.teamLine.geometry.dispose();
      this.teamLine.material.dispose();
      this.teamLine = null;
    }
    if (bearing === null || bearing === undefined) return;
    const s = this.fieldScale || 1;
    const HALF = 700 * s; // ground extent — the line reaches the field edge
    // The line runs perpendicular to the split normal: direction bearing+90°.
    const dx = -Math.sin(bearing);
    const dz = Math.cos(bearing);
    const y = (x, z) => (this.heightFn ? this.heightFn(x, z) : 0) + 1.5;
    const STEP = 25; // dense sampling so the dashes follow the terrain
    const pts = [];
    for (let t = -HALF; t <= HALF; t += STEP) {
      const x = dx * t;
      const z = dz * t;
      pts.push(new THREE.Vector3(x, y(x, z), z));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineDashedMaterial({
      color: 0xf1f5f9,
      dashSize: 22 * s,
      gapSize: 16 * s,
      transparent: true,
      opacity: 0.55,
    });
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances(); // required for the dash pattern
    this.scene.add(line);
    this.teamLine = line;
  }

  // Raycast a pointer event onto the ground plane.
  pickGround(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this._v2.set(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this._v2, this.camera);
    const hits = this.raycaster.intersectObject(this.ground);
    return hits.length ? hits[0].point : null;
  }

  // Lazily build (and remember) one in-flight shot's visuals: the shell and
  // its trail, plus a two-layer flare — a tank-tinted halo and a white-hot
  // core — that pulses as the shell flies. Keyed by the shot object so
  // several shells from the same tank can fly at once. Tinted to match the
  // shooter's tank color.
  shotVisual(shot, shooter) {
    let v = this.shotVisuals.get(shot);
    if (!v) {
      const tankColor = this.tankMeshes.get(shooter)?.colorHex ?? 0xfde68a;
      const shell = new THREE.Mesh(
        new THREE.SphereGeometry(6, 20, 16),
        new THREE.MeshStandardMaterial({
          color: tankColor,
          emissive: tankColor,
          emissiveIntensity: 0.6,
        })
      );
      shell.castShadow = true;
      shell.visible = false;
      const trail = new THREE.Line(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: tankColor, transparent: true, opacity: 0.9 })
      );
      trail.visible = false;
      // The flare: additive camera-facing sprites sharing the one gradient
      // texture — the halo wears the tank color, the core stays white-hot.
      // Each shot draws its own pulse phase so overlapping shells never
      // glow in lockstep.
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.glowTexture,
          color: tankColor,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
        })
      );
      const core = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.glowTexture,
          color: 0xffffff,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
        })
      );
      halo.visible = false;
      core.visible = false;
      this.scene.add(shell, trail, halo, core);
      v = { shell, trail, halo, core, phase: Math.random() * Math.PI * 2 };
      this.shotVisuals.set(shot, v);
    }
    return v;
  }

  updateProjectile(shot, shooter) {
    if (!shot || !shot.proj || shot.proj.done) {
      // Hide this shot's shell/trail/flare if its visuals already exist —
      // peeking instead of building lazily, so a shot cleared out from under
      // it (game over) can't leave a shell frozen mid-air.
      const v = this.shotVisuals.get(shot);
      if (v) {
        v.shell.visible = false;
        v.trail.visible = false;
        v.halo.visible = false;
        v.core.visible = false;
      }
      return;
    }
    const v = this.shotVisual(shot, shooter);
    v.shell.visible = true;
    v.shell.position.copy(shot.proj.pos);
    // Flare animation: a slow breathing pulse drives the shell's swell and
    // glow, the halo's size and brightness, and the core's counter-pulse,
    // with a faster flicker riding on top of the halo and trail.
    const t = this.clock;
    const s = Math.sin(t * 11 + v.phase);
    const flicker = Math.sin(t * 27 + v.phase * 1.9);
    v.shell.scale.setScalar(1 + 0.15 * s);
    v.shell.material.emissiveIntensity = 0.9 + 0.35 * s;
    v.halo.visible = true;
    v.halo.position.copy(shot.proj.pos);
    v.halo.scale.setScalar(34 * (1 + 0.22 * s + 0.08 * flicker));
    v.halo.material.opacity = 0.7 + 0.15 * s;
    v.core.visible = true;
    v.core.position.copy(shot.proj.pos);
    v.core.scale.setScalar(15 * (1 + 0.3 * s));
    v.core.material.opacity = 0.8 + 0.2 * s;
    if (shot.proj.points.length > 1) {
      v.trail.visible = true;
      v.trail.material.opacity = 0.85 + 0.1 * flicker;
      // Rebuild instead of writing into a stale buffer: setFromPoints on an
      // existing geometry with a smaller buffer fails, which can throw
      // mid-turn and wedge the game.
      v.trail.geometry.dispose();
      v.trail.geometry = new THREE.BufferGeometry().setFromPoints(
        shot.proj.points
      );
    }
  }

  // Drop one spent shot's shell/trail pair and flare sprites (its shell has
  // landed or its tank was destroyed). The persistent trace stays on the
  // field. The flare sprites share the one glow texture — and the internal
  // sprite geometry — with every other flare, so only their own materials
  // are disposed.
  dropShotVisual(shot) {
    const v = this.shotVisuals.get(shot);
    if (!v) return;
    this.scene.remove(v.shell, v.trail, v.halo, v.core);
    v.shell.geometry.dispose();
    v.shell.material.dispose();
    v.trail.geometry.dispose();
    v.trail.material.dispose();
    v.halo.material.dispose();
    v.core.material.dispose();
    this.shotVisuals.delete(shot);
  }

  // Drop every shell/trail pair, flare, and landed trace. A fresh game
  // replaces the tank objects, and their old visuals would otherwise linger
  // in the scene (stale traces) and leak memory.
  clearShotVisuals() {
    for (const v of this.shotVisuals.values()) {
      for (const obj of [v.shell, v.trail]) {
        this.scene.remove(obj);
        obj.geometry.dispose();
        obj.material.dispose();
      }
      this.scene.remove(v.halo, v.core);
      v.halo.material.dispose();
      v.core.material.dispose();
    }
    this.shotVisuals.clear();
    for (const t of this.traceVisuals.values()) {
      this.scene.remove(t);
      t.geometry.dispose();
      t.material.dispose();
    }
    this.traceVisuals.clear();
  }

  // The persistent trace of a shooter's latest landing: one line per shooter,
  // built lazily, redrawn (or cleared with null points) on every landing.
  setTrace(points, shooter) {
    let t = this.traceVisuals.get(shooter);
    if (!t) {
      const tankColor = this.tankMeshes.get(shooter)?.colorHex ?? 0xfde68a;
      t = new THREE.Line(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: tankColor, transparent: true, opacity: 0.45 })
      );
      t.visible = false;
      this.scene.add(t);
      this.traceVisuals.set(shooter, t);
    }
    if (!points || points.length < 2) {
      t.visible = false;
      return;
    }
    t.geometry.dispose();
    t.geometry = new THREE.BufferGeometry().setFromPoints(points);
    t.visible = true;
  }

  explode(x, z, scale = 1) {
    const baseY = this.heightFn ? this.heightFn(x, z) : 0;
    const group = new THREE.Group();

    const flash = new THREE.Mesh(
      new THREE.SphereGeometry(10 * scale, 20, 16),
      new THREE.MeshBasicMaterial({
        color: 0xfbbf24, transparent: true, opacity: 0.85,
      })
    );
    flash.position.set(x, baseY + 10, z);

    const n = 42;
    const pos = new Float32Array(n * 3);
    const vels = [];
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(
        Math.random() - 0.5,
        Math.random() * 1.5 + 0.4,
        Math.random() - 0.5
      ).normalize().multiplyScalar((120 + Math.random() * 180) * scale);
      vels.push(v);
    }
    const pgeo = new THREE.BufferGeometry();
    pgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(
      pgeo,
      new THREE.PointsMaterial({
        color: 0xf87171, size: 7 * scale, transparent: true,
      })
    );
    pts.position.set(x, baseY + 6, z);

    group.add(flash, pts);
    this.scene.add(group);
    this.explosions.push({ group, flash, pts, vels, t: 0, life: 0.9, scale });

    // The ground keeps the scar: a charred decal draped on the terrain at
    // the impact point, sized off the blast (bigger shell, bigger burn).
    this.addScorchMark(x, z, 10 * scale * (0.85 + Math.random() * 0.3));
  }

  // A blast scar decal: a ringed disc whose every vertex is sampled from the
  // height sampler and lifted just above the surface (like the grid lines),
  // so it hugs hills and slopes without deforming anything. The texture is
  // the shared scorch; a random spin keeps each scar's ragged edge unique.
  addScorchMark(x, z, radius) {
    const SEG = 26;                    // segments around the rim
    const RINGS = [0.45, 0.75, 1.0];   // radial samples, inner → rim
    const rot = Math.random() * Math.PI * 2;
    const lift = 0.6;
    const y = (wx, wz) => (this.heightFn ? this.heightFn(wx, wz) : 0) + lift;

    const pos = [];
    const uv = [];
    const idx = [];
    // Centre vertex.
    pos.push(x, y(x, z), z);
    uv.push(0.5, 0.5);
    for (const f of RINGS) {
      for (let i = 0; i < SEG; i++) {
        const a = rot + (i / SEG) * Math.PI * 2;
        const wx = x + Math.cos(a) * radius * f;
        const wz = z + Math.sin(a) * radius * f;
        pos.push(wx, y(wx, wz), wz);
        uv.push(0.5 + 0.5 * f * Math.cos(a), 0.5 + 0.5 * f * Math.sin(a));
      }
    }
    // Centre fan (wound so the faces point up).
    for (let i = 0; i < SEG; i++) {
      const j = (i + 1) % SEG;
      idx.push(0, 1 + j, 1 + i);
    }
    // Quads between consecutive rings.
    for (let k = 0; k < RINGS.length - 1; k++) {
      const b = 1 + k * SEG;
      for (let i = 0; i < SEG; i++) {
        const j = (i + 1) % SEG;
        idx.push(b + i, b + j, b + SEG + i);
        idx.push(b + j, b + SEG + j, b + SEG + i);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, this.scorchMaterial);
    this.scene.add(mesh);
    this.scorchMarks.push(mesh);
    // Retire the oldest scars once the field is full of them.
    while (this.scorchMarks.length > MAX_SCORCH_MARKS) {
      const old = this.scorchMarks.shift();
      this.scene.remove(old);
      old.geometry.dispose();
    }
  }

  // Wreckage burst for a destroyed tank: chunks in the tank's own turret
  // color are flung outward with gravity and tumble as they fall to the
  // ground. Fired alongside the classic fireball in main.js.
  explodeTankWreckage(tank) {
    const baseY = this.heightFn ? this.heightFn(tank.x, tank.z) : 0;
    const group = new THREE.Group();
    const bits = [];
    const n = 22;
    for (let i = 0; i < n; i++) {
      const s = 6 + Math.random() * 8;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(s, s * (0.4 + Math.random() * 0.4), s * (0.5 + Math.random() * 0.6)),
        new THREE.MeshStandardMaterial({ color: tank.colorHex, roughness: 0.7 })
      );
      mesh.position.set(
        tank.x + (Math.random() - 0.5) * 24,
        baseY + 14 + Math.random() * 22,
        tank.z + (Math.random() - 0.5) * 24
      );
      const v = new THREE.Vector3(
        Math.random() - 0.5,
        Math.random() * 1.1 + 0.5,
        Math.random() - 0.5
      ).normalize().multiplyScalar(110 + Math.random() * 160);
      group.add(mesh);
      bits.push({
        mesh,
        vel: v,
        spin: new THREE.Vector3(
          Math.random() * 9 - 4.5,
          Math.random() * 9 - 4.5,
          Math.random() * 9 - 4.5
        ),
      });
    }
    this.scene.add(group);
    this.wreckage.push({ group, bits, t: 0, life: 2.2 });
  }

  // Advance debris: ballistic fall with tumbling, rest on the terrain, and
  // fade out over the last stretch of life.
  updateWreckage(dt) {
    for (let i = this.wreckage.length - 1; i >= 0; i--) {
      const w = this.wreckage[i];
      w.t += dt;
      if (w.t >= w.life) {
        this.scene.remove(w.group);
        w.group.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) o.material.dispose();
        });
        this.wreckage.splice(i, 1);
        continue;
      }
      const fadeStart = w.life - 0.7;
      for (const b of w.bits) {
        if (b.resting) continue;
        b.vel.y -= 320 * dt;
        b.mesh.position.addScaledVector(b.vel, dt);
        b.mesh.rotation.x += b.spin.x * dt;
        b.mesh.rotation.y += b.spin.y * dt;
        b.mesh.rotation.z += b.spin.z * dt;
        const gY = this.heightFn ? this.heightFn(b.mesh.position.x, b.mesh.position.z) : 0;
        if (b.mesh.position.y <= gY) {
          b.mesh.position.y = gY;
          b.resting = true; // debris stays put where it lands
        }
        if (w.t > fadeStart) {
          b.mesh.material.transparent = true;
          b.mesh.material.opacity = Math.max(0, (w.life - w.t) / 0.7);
        }
      }
    }
  }

  resize(w, h) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(dt) {
    this.clock += dt; // drives the projectile flare pulsing
    this.controls.update();
    this.updateWreckage(dt);
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const ex = this.explosions[i];
      ex.t += dt;
      const prog = ex.t / ex.life;
      if (prog >= 1) {
        this.scene.remove(ex.group);
        ex.group.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) o.material.dispose();
        });
        this.explosions.splice(i, 1);
        continue;
      }
      const a = 1 - prog;
      ex.flash.scale.setScalar(1 + prog * 6 * ex.scale);
      ex.flash.material.opacity = 0.85 * a;
      const attr = ex.pts.geometry.attributes.position;
      for (let j = 0; j < ex.vels.length; j++) {
        const v = ex.vels[j];
        v.y -= 300 * dt;
        attr.setXYZ(
          j,
          attr.getX(j) + v.x * dt,
          Math.max(0, attr.getY(j) + v.y * dt),
          attr.getZ(j) + v.z * dt
        );
      }
      attr.needsUpdate = true;
      ex.pts.material.opacity = a;
    }
    this.renderer.render(this.scene, this.camera);
  }
}