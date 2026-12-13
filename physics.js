// physics.js — true 3D ballistic simulation
// World axes: x/z are the ground plane, y is altitude.

import * as THREE from 'three';

export const Physics = (() => {
  const GRAVITY = 320; // world-units/s^2 pull on the y axis

  function launch(origin, bearing, elevationDeg, speed, baseY = 8) {
    const el = (elevationDeg * Math.PI) / 180;
    const horiz = speed * Math.cos(el);
    return {
      pos: new THREE.Vector3(origin.x, baseY, origin.z),
      vel: new THREE.Vector3(
        Math.cos(bearing) * horiz,
        speed * Math.sin(el),
        Math.sin(bearing) * horiz
      ),
      points: [], // world-space path, kept for the flight trail
      done: false,
    };
  }

  // wind: optional { angle, strength } — a constant horizontal force on the
  // projectile. Strength is deliberately never revealed to the player.
  // heightFn: optional terrain height sampler; shells land on the hills.
  // halfField: the battlefield's half-extent (scaled by the map-size picker);
  // a shell that sails well past it is culled so a turn can never stall on
  // one landing off the map.
  function step(p, dt, wind = null, heightFn = null, halfField = 700) {
    if (p.done) return;
    p.vel.y -= GRAVITY * dt;
    if (wind) {
      p.vel.x += Math.cos(wind.angle) * wind.strength * dt;
      p.vel.z += Math.sin(wind.angle) * wind.strength * dt;
    }
    p.pos.addScaledVector(p.vel, dt);
    p.points.push(p.pos.clone());
    // A shot ends when it touches the ground — or once it has sailed
    // well beyond the field, so the turn can never stall on a shell that
    // lands off the map.
    const groundY = heightFn ? heightFn(p.pos.x, p.pos.z) : 0;
    const groundHit = p.pos.y <= groundY;
    if (groundHit || Math.abs(p.pos.x) > halfField + 60 || Math.abs(p.pos.z) > halfField + 60) {
      if (groundHit) p.pos.y = groundY; // rest on the terrain surface
      p.done = true;
    }
  }

  function groundDist(p, t) {
    return Math.hypot(p.pos.x - t.x, p.pos.z - t.z);
  }

  // Near miss: damage falls off with distance from the blast centre.
  function splashDamage(dist, radius = 110) {
    if (dist >= radius) return 0;
    return Math.max(6, Math.round(65 * (1 - dist / radius)));
  }

  return { GRAVITY, launch, step, groundDist, splashDamage };
})();