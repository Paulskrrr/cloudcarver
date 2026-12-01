// Boost rings: blue hoops standing across the track. Full rings hang in the air (fly or
// jump through them), half rings rise out of the snow (ride through them). Passing
// through gives a speed kick (Player.addBoost). Placement is seeded per terrain chunk, so
// a run's rings are stable; chunks behind the rider are recycled.
import * as THREE from 'three';
import { WORLD } from '../config.js';
import { mulberry32 } from '../core/rng.js';

const COLOR = 0x4aa8ff;
const GROUND_R = 3.6; // m
const AIR_R = 3.2;
const GROUND_BOOST = 16; // m/s
const AIR_BOOST = 12;
const REACH = 1.3; // m: rider radius added to the ring's
const GROUND_CHANCE = 0.3; // per 64 m chunk: roughly one half ring every 200 m
const AIR_CHANCE = 0.18; // and one air ring every 350 m
const MIN_D = 140; // m: nothing in the first stretch
const PULSE = 0.6; // s: collected ring swells and fades

export class Boosts {
  constructor(scene, heightfield, quality, player) {
    this.scene = scene;
    this.hf = heightfield;
    this.player = player;
    this.L = WORLD.chunkLength;
    this.ahead = quality.chunksAhead + 1;
    this.chunks = new Map(); // k -> items
    this.free = [];
    this.t = 0;
    this.prev = new THREE.Vector3();
    this.hasPrev = false;

    const ring = (arc) => new THREE.TorusGeometry(1, 0.16, 10, 40, arc);
    const disc = (arc) => new THREE.CircleGeometry(0.98, 36, 0, arc);
    this.geo = { full: [ring(Math.PI * 2), disc(Math.PI * 2)], half: [ring(Math.PI), disc(Math.PI)] };
    this.ringMat = new THREE.MeshBasicMaterial({ color: COLOR, transparent: true, opacity: 0.95, side: THREE.DoubleSide });
    this.discMat = new THREE.MeshBasicMaterial({ color: COLOR, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
  }

  _make(half) {
    const g = this.geo[half ? 'half' : 'full'];
    const group = new THREE.Group();
    // Each ring owns its materials, so a collected one can fade without touching the rest.
    const ringMat = this.ringMat.clone();
    const discMat = this.discMat.clone();
    group.add(new THREE.Mesh(g[0], ringMat), new THREE.Mesh(g[1], discMat));
    group.userData = { ringMat, discMat };
    this.scene.add(group);
    return group;
  }

  _spawn(k) {
    const hf = this.hf;
    const rng = mulberry32((hf.seed ^ Math.imul(k, 0x85ebca6b) ^ 0x2545f491) >>> 0);
    const list = [];
    const d0 = k * this.L;
    const add = (half, d, off, lift) => {
      const x = hf.centerX(d) + off;
      const z = -d;
      const r = half ? GROUND_R : AIR_R;
      const y = hf.height(x, z) + (half ? -0.4 : lift);
      const tx = hf.centerX(d + 1) - hf.centerX(d);
      const yaw = Math.atan2(tx, -1);
      const i = this.free.findIndex((f) => f.userData.half === half);
      let g;
      if (i >= 0) g = this.free.splice(i, 1)[0];
      else {
        g = this._make(half);
        g.userData.half = half;
      }
      g.userData.t = -1; // not collected
      g.userData.ringMat.opacity = 0.95;
      g.userData.discMat.opacity = 0.22;
      g.position.set(x, y + (half ? 0 : r), z);
      g.rotation.set(0, yaw, 0);
      g.scale.setScalar(r);
      g.userData.r = r;
      g.userData.boost = half ? GROUND_BOOST : AIR_BOOST;
      g.userData.nx = Math.sin(yaw);
      g.userData.nz = Math.cos(yaw);
      g.visible = true;
      list.push(g);
    };
    if (d0 >= MIN_D) {
      if (rng() < GROUND_CHANCE) add(true, d0 + 6 + rng() * (this.L - 12), (rng() * 2 - 1) * 5, 0);
      if (rng() < AIR_CHANCE) add(false, d0 + 6 + rng() * (this.L - 12), (rng() * 2 - 1) * 5, rng() < 0.6 ? 0.8 + rng() * 2.5 : 7 + rng() * 8);
    }
    this.chunks.set(k, list);
  }

  _release(k) {
    for (const g of this.chunks.get(k)) {
      g.visible = false;
      this.free.push(g);
    }
    this.chunks.delete(k);
  }

  reset() {
    for (const k of [...this.chunks.keys()]) this._release(k);
    this.hasPrev = false;
  }

  update(dt, ps) {
    this.t += dt;
    const pos = ps.position;
    const k0 = Math.floor(-pos.z / this.L);
    for (const k of [...this.chunks.keys()]) if (k < k0 - 1 || k > k0 + this.ahead + 1) this._release(k);
    for (let k = Math.max(0, k0 - 1); k <= k0 + this.ahead; k++) if (!this.chunks.has(k)) this._spawn(k);

    const pulse = 1 + 0.04 * Math.sin(this.t * 4);
    for (const [k, list] of this.chunks) {
      if (Math.abs(k - k0) > 1) {
        for (const g of list) if (g.userData.t < 0) g.scale.setScalar(g.userData.r * pulse);
        continue;
      }
      for (const g of list) {
        const u = g.userData;
        if (u.t >= 0) {
          // Collected: swell and fade out.
          u.t += dt;
          const f = Math.min(1, u.t / PULSE);
          g.scale.setScalar(u.r * (1 + 1.6 * f * (2 - f)));
          u.ringMat.opacity = 0.95 * (1 - f);
          u.discMat.opacity = 0.55 * (1 - f * f);
          if (f >= 1) g.visible = false;
          continue;
        }
        g.scale.setScalar(u.r * pulse);
        if (!this.hasPrev) continue;
        // Crossed the ring's plane this frame, inside its radius?
        const ax = pos.x - g.position.x, ay = pos.y - g.position.y, az = pos.z - g.position.z;
        const bx = this.prev.x - g.position.x, by = this.prev.y - g.position.y, bz = this.prev.z - g.position.z;
        const na = ax * u.nx + az * u.nz;
        const nb = bx * u.nx + bz * u.nz;
        if (na * nb > 0 && Math.abs(na) > 0.5) continue;
        const s = na === nb ? 0 : nb / (nb - na);
        const cx = bx + (ax - bx) * s, cy = by + (ay - by) * s, cz = bz + (az - bz) * s;
        const along = cx * u.nx + cz * u.nz;
        const lat = Math.hypot(cx - along * u.nx, cz - along * u.nz);
        if (Math.hypot(lat, cy) < u.r + REACH && !(g.userData.half && cy < -0.8)) {
          u.t = 0;
          this.player.addBoost(u.boost);
        }
      }
    }
    this.prev.copy(pos);
    this.hasPrev = true;
  }

  dispose() {
    for (const list of [...this.chunks.values(), this.free]) {
      for (const g of list) {
        this.scene.remove(g);
        g.userData.ringMat.dispose();
        g.userData.discMat.dispose();
      }
    }
    for (const g of [...this.geo.full, ...this.geo.half]) g.dispose();
    this.ringMat.dispose();
    this.discMat.dispose();
  }
}
