// What kicks up snow: carve spray from the board edge, the ollie pop, the snow shed by
// the board just after take-off, the landing ring and billow, and brushes with props.
// All of it feeds the one SnowPuffs pool; nothing here is drawn or allocated per frame.
//
// Ground reaction: the ride physics already blends a drag multiplier per ground type
// (heightfield.groundAt), so "how loose is the snow" is read off that value: groomed
// gives a light dust, powder a deep plume, moguls and rocky sit in between. Leaving the
// track (heightfield.trackWeight) loosens the snow too.
import { PHYS, WORLD } from '../config.js';
import { clamp, lerp, smoothstep } from '../core/math.js';

const TAU = Math.PI * 2;
const DRY = WORLD.grounds.groomed.drag;
const DEEP = WORLD.grounds.powder.drag;

const SPRAY_RATE = 170; // puffs/s at full lock, top speed, mid ground, density 1
const SHED_TIME = 0.75; // s of airtime during which the board still sheds snow
const BUMP_COOLDOWN = 0.35; // s between contact bursts (scraping along stays quiet)
const OFF_TRACK = 0.7; // looseness of untracked snow beside the groomed ribbon
const COLLIDER = 4; // floats per collider in Obstacles: x, z, radius, topY
const TREE_MIN_TOP = 2.3; // m: a collider standing this tall is a pine (boulders are ~1 m)

const rand = (a, b) => a + Math.random() * (b - a);

export class SnowEffects {
  constructor(puffs, heightfield, obstacles, quality) {
    this.puffs = puffs;
    this.hf = heightfield;
    this.obstacles = obstacles;
    this.density = quality.puffDensity;
    // The snow under the rider: plane at (px, pz), refreshed while riding or on events.
    this.px = 0;
    this.py = 0;
    this.pz = 0;
    this.gx = 0;
    this.gz = 0;
    // The last collider findProp() matched.
    this.hitX = 0;
    this.hitZ = 0;
    this.hitR = 0;
    this.hitTop = 0; // how far it stands above the snow
    this.reset();
  }

  reset() {
    this.carry = 0;
    this.shed = 0;
    this.touching = false;
    this.cooldown = 0;
  }

  /** Whole number of puffs for a burst of `n` on this tier. */
  amount(n) {
    return Math.max(1, Math.round(n * this.density));
  }

  /** 0 = hard groomed snow, 1 = deep powder. */
  looseness(ps) {
    const hf = this.hf;
    const p = ps.position;
    hf.groundAt(-p.z);
    const ground = clamp((hf.groundDrag - DRY) / (DEEP - DRY), 0, 1);
    hf.height(p.x, p.z); // sets trackWeight
    return Math.max(ground, (1 - hf.trackWeight) * OFF_TRACK);
  }

  setGround(ps) {
    const p = ps.position;
    const n = ps.normal;
    this.px = p.x;
    this.py = p.y;
    this.pz = p.z;
    this.gx = -n.x / n.y;
    this.gz = -n.z / n.y;
  }

  /** Spawn on the current ground plane at world (x, z), h above the snow. */
  emit(x, z, h, vx, vh, vz, size, life, gravity, drag, squash, delay) {
    const floor = this.py + this.gx * (x - this.px) + this.gz * (z - this.pz);
    this.puffs.spawn(x, floor, z, this.gx, this.gz, h, vx, vh, vz, size, life, gravity, drag, squash, delay);
  }

  update(dt, ps) {
    const ev = ps.events;
    const riding = ps.state === 'ride';
    if (riding) this.setGround(ps);
    this.cooldown -= dt;

    if (ev.ollie) this.ollie(ps);
    if (ev.landed) this.land(ps);
    if (ev.boost > 0) this.boost(ps, ev.boost);
    if (ev.bumped && !this.touching && this.cooldown <= 0) this.brush(ps);
    this.touching = ev.bumped;

    if (riding) {
      this.spray(dt, ps);
      this.shed = 0;
    } else {
      this.carry = 0;
      this.trailOff(dt, ps);
    }
  }

  /**
   * Wingsuit landing boost: a rooster tail of snow kicked up behind the board, thrown
   * back and up as the rider surges forward. Bigger for a bigger boost.
   */
  boost(ps, amount) {
    const k = clamp(amount / PHYS.wingLandBoost, 0.3, 1);
    const p = ps.position;
    const v = ps.velocity;
    const hs = Math.hypot(v.x, v.z) || 1;
    const fx = v.x / hs; // travel direction
    const fz = v.z / hs;
    const n = this.amount(22 * k);
    for (let i = 0; i < n; i++) {
      const back = rand(1, 3.5) * k;
      const side = rand(-1, 1);
      this.emit(
        p.x - fx * rand(0.2, 0.8),
        p.z - fz * rand(0.2, 0.8),
        0.2,
        v.x * rand(0.6, 0.85) - fx * back - fz * side * 1.6,
        rand(1.5, 4.5) * k,
        v.z * rand(0.6, 0.85) - fz * back + fx * side * 1.6,
        rand(0.1, 0.18) * (0.8 + 0.4 * k),
        rand(0.5, 0.9),
        4,
        2.6,
        0.5,
        rand(0, 0.12),
      );
    }
  }

  /** A fan of snow thrown off the active edge, to the outside of the turn (or, braking, off the heel edge). */
  spray(dt, ps) {
    const brake = Math.max(0, -(ps.fwd || 0));
    const lock = Math.max(Math.abs(ps.steer), brake * 0.85);
    if (lock < 0.12) {
      this.carry = 0;
      return;
    }
    const loose = this.looseness(ps);
    // Loose snow starts flying with a lighter touch.
    const hard = smoothstep(lerp(0.3, 0.12, loose), 1, lock);
    const sf = clamp(ps.speedFrac, 0, 1);
    const power = hard * sf;
    this.carry += power * SPRAY_RATE * lerp(0.45, 1.5, loose) * this.density * dt;
    if (this.carry < 1) return;

    const side = Math.abs(ps.steer) >= brake * 0.85 ? (ps.steer >= 0 ? -1 : 1) : 1; // braking: heel edge
    const cx = Math.cos(ps.heading) * side; // across the board, outward
    const cz = Math.sin(ps.heading) * side;
    const fx = Math.sin(ps.heading); // along the board, nose first
    const fz = -Math.cos(ps.heading);
    const v = ps.velocity;
    while (this.carry >= 1) {
      this.carry -= 1;
      const along = rand(-0.75, 0.15); // mostly off the back half
      const lag = Math.random() * dt; // spread over the frame so fast spray isn't beaded
      const out = rand(1.5, 4.2) * (0.6 + 0.8 * hard);
      const carryOn = rand(0.68, 0.92); // share of the rider's speed the snow keeps
      const chunk = Math.random() < 0.18 ? 1.7 : 1; // a few fat clumps among the fine stuff
      this.emit(
        this.px + fx * along + cx * 0.25 - v.x * lag,
        this.pz + fz * along + cz * 0.25 - v.z * lag,
        0.22,
        v.x * carryOn + cx * out + rand(-0.6, 0.6),
        rand(1.2, 2.8 + 3 * power) * lerp(0.7, 1.25, loose),
        v.z * carryOn + cz * out + rand(-0.6, 0.6),
        rand(0.08, 0.17) * lerp(0.75, 1.35, loose) * chunk,
        rand(0.35, 0.6) * lerp(0.85, 1.4, loose),
        lerp(4, 5.5, loose),
        2.2,
        1,
        0,
      );
    }
  }

  /** Take-off pop: a low skirt of powder off the tail, left behind on the snow. */
  ollie(ps) {
    const loose = this.looseness(ps);
    const p = ps.position;
    const v = ps.velocity;
    const fx = Math.sin(ps.heading);
    const fz = -Math.cos(ps.heading);
    // The rider is already a frame into the air: put the burst back on the snow.
    const y = this.hf.height(p.x, p.z);
    this.py = y;
    this.px = p.x;
    this.pz = p.z;
    const count = this.amount(lerp(14, 24, loose));
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const s = rand(0.8, 2.8);
      this.emit(
        p.x - fx * 0.6 + Math.cos(a) * 0.3,
        p.z - fz * 0.6 + Math.sin(a) * 0.3,
        0.1,
        v.x * rand(0.3, 0.65) + Math.cos(a) * s,
        rand(0.5, 2.4),
        v.z * rand(0.3, 0.65) + Math.sin(a) * s,
        rand(0.1, 0.22) * lerp(0.85, 1.2, loose),
        rand(0.45, 0.8),
        3.5,
        2.8,
        0.85,
        0,
      );
    }
  }

  /** Just after any take-off the board still sheds a thinning ribbon of snow. */
  trailOff(dt, ps) {
    if (ps.airTime < PHYS.microAir || ps.airTime > SHED_TIME) return; // bumps stay silent
    this.shed += (1 - ps.airTime / SHED_TIME) * 90 * this.density * dt;
    const p = ps.position;
    const v = ps.velocity;
    const fx = Math.sin(ps.heading);
    const fz = -Math.cos(ps.heading);
    while (this.shed >= 1) {
      this.shed -= 1;
      const along = rand(-0.8, 0.5);
      const x = p.x + fx * along + rand(-0.2, 0.2);
      const z = p.z + fz * along + rand(-0.2, 0.2);
      // These start in mid air: a level plane through the board, with no snow to settle on.
      this.puffs.spawn(
        x, p.y - 20, z, 0, 0, 19.85,
        v.x * 0.65 + rand(-0.9, 0.9), v.y * 0.7 + rand(-1.2, 0.2), v.z * 0.65 + rand(-0.9, 0.9),
        rand(0.05, 0.12), rand(0.4, 0.7), 5, 1.4,
      );
    }
  }

  /**
   * Touchdown: a soft ring that rolls out across the snow, plus an upward billow for
   * harder landings. Impact runs ~2 m/s (small ollie), ~6 (typical), 12-17 (ledge and
   * cliff drops). `power` fills up over ordinary landings; `huge` adds the heavy drops
   * on top, with a wider, taller burst and a second ring that follows the first.
   */
  land(ps) {
    const loose = this.looseness(ps);
    this.setGround(ps);
    const hit = smoothstep(1.5, 9.5, ps.events.landImpact);
    const big = smoothstep(1.1, 1.9, ps.airTime); // long drops: cliffs and big kickers
    const power = clamp(hit * 0.8 + big * 0.35, 0, 1);
    const huge = smoothstep(9.5, 16.5, ps.events.landImpact);
    const p = ps.position;
    const v = ps.velocity;

    // Ring: evenly spaced so it reads as a ring, jittered so it doesn't look drawn.
    const ring = this.amount(14 + 22 * power + 10 * huge);
    const spin = Math.random() * TAU;
    for (let i = 0; i < ring; i++) {
      const a = spin + (i / ring) * TAU + rand(-0.08, 0.08);
      const c = Math.cos(a);
      const s = Math.sin(a);
      const speed = (3 + 6.5 * power + 3.5 * huge) * rand(0.78, 1.18);
      this.emit(
        p.x + c * 0.45,
        p.z + s * 0.45,
        0.22,
        v.x * 0.65 + c * speed,
        rand(0.2, 0.7),
        v.z * 0.65 + s * speed,
        (0.16 + 0.18 * power + 0.12 * huge) * rand(0.6, 1.25) * lerp(0.85, 1.15, loose),
        0.45 + 0.35 * power + 0.25 * huge + rand(0, 0.12),
        1.2,
        3.2,
        0.55,
        0,
      );
    }

    // Heavy drops only: a second, slower ring a beat behind the first.
    const echo = Math.round(20 * huge * this.density);
    for (let i = 0; i < echo; i++) {
      const a = spin + ((i + 0.5) / echo) * TAU + rand(-0.12, 0.12);
      const c = Math.cos(a);
      const s = Math.sin(a);
      const speed = (3.5 + 3 * huge) * rand(0.8, 1.15);
      this.emit(
        p.x + c * 0.35, p.z + s * 0.35, 0.2,
        v.x * 0.7 + c * speed, rand(0.4, 1.4), v.z * 0.7 + s * speed,
        (0.14 + 0.14 * huge) * rand(0.7, 1.2), 0.6 + 0.35 * huge, 1.4, 2.8, 0.6,
        0.12 + rand(0, 0.04),
      );
    }

    // Billow: big slow puffs that drift up and hang for a moment.
    const billow = Math.round((power * 26 + huge * 18 + loose * 8) * this.density);
    for (let i = 0; i < billow; i++) {
      const a = Math.random() * TAU;
      const speed = rand(1.2 + 2 * huge, 2.8 + 3.2 * power + 3 * huge);
      this.emit(
        p.x + Math.cos(a) * 0.35,
        p.z + Math.sin(a) * 0.35,
        0.2,
        v.x * rand(0.45, 0.75) + Math.cos(a) * speed,
        rand(1, 2.4 + 3 * power + 2.5 * huge),
        v.z * rand(0.45, 0.75) + Math.sin(a) * speed,
        rand(0.1, 0.2 + 0.15 * power + 0.14 * huge),
        rand(0.55, 0.85 + 0.5 * power + 0.35 * huge),
        2.2,
        2.4,
        1,
        rand(0, 0.07),
      );
    }
  }

  /**
   * The prop the rider just touched, written to this.hit*. Reads the Obstacles collider
   * arrays directly (events only say that something was bumped).
   */
  findProp(pos) {
    const o = this.obstacles;
    let best = Infinity;
    for (let s = 0; s < o.slots; s++) {
      const col = o.colliders[s];
      const end = o.colliderCount[s] * COLLIDER;
      for (let i = 0; i < end; i += COLLIDER) {
        // Distance to the collider's rim: the rider has just been pushed out onto it.
        const gap = Math.hypot(pos.x - col[i], pos.z - col[i + 1]) - col[i + 2];
        if (gap >= best || pos.y >= col[i + 3]) continue;
        best = gap;
        this.hitX = col[i];
        this.hitZ = col[i + 1];
        this.hitR = col[i + 2];
        this.hitTop = col[i + 3];
      }
    }
    if (best >= PHYS.riderRadius + 0.5) return false;
    // Height above the snow at the prop's own foot, so a slope can't pass a pine off as a rock.
    this.hitTop -= this.hf.height(this.hitX, this.hitZ);
    return true;
  }

  /**
   * Brushing a prop: a puff at the contact, and a little snow shaken off a pine. A bump
   * with no prop nearby is a glance off a rock face.
   */
  brush(ps) {
    this.cooldown = BUMP_COOLDOWN;
    if (!this.findProp(ps.position)) {
      this.scrape(ps);
      return;
    }
    this.setGround(ps);
    const p = ps.position;
    const v = ps.velocity;
    // Unit vector from the prop toward the rider.
    const len = Math.hypot(p.x - this.hitX, p.z - this.hitZ) || 1;
    const nx = (p.x - this.hitX) / len;
    const nz = (p.z - this.hitZ) / len;
    const cx = p.x - nx * PHYS.riderRadius;
    const cz = p.z - nz * PHYS.riderRadius;

    const count = this.amount(14);
    for (let i = 0; i < count; i++) {
      const out = rand(0.8, 3);
      this.emit(
        cx + rand(-0.25, 0.25),
        cz + rand(-0.25, 0.25),
        rand(0.15, 1),
        v.x * rand(0.25, 0.55) + nx * out + rand(-1, 1),
        rand(0.3, 2.4),
        v.z * rand(0.25, 0.55) + nz * out + rand(-1, 1),
        rand(0.07, 0.17),
        rand(0.4, 0.75),
        4,
        2.6,
        1,
        0,
      );
    }

    if (this.hitTop < TREE_MIN_TOP) return; // a boulder: dust only
    // Snow slides off the boughs: clumps from the skirt up, upper ones a beat later.
    const clumps = this.amount(26);
    const toward = Math.atan2(nz, nx);
    for (let i = 0; i < clumps; i++) {
      const k = Math.random(); // 0 = low boughs, 1 = near the top
      const a = toward + rand(-1.9, 1.9); // mostly the side facing the rider
      const r = this.hitR * lerp(1.5, 0.5, k);
      this.emit(
        this.hitX + Math.cos(a) * r,
        this.hitZ + Math.sin(a) * r,
        lerp(0.9, Math.max(1.2, this.hitTop * 0.85), k),
        Math.cos(a) * rand(0.3, 1.2),
        rand(-0.2, 0.9),
        Math.sin(a) * rand(0.3, 1.2),
        rand(0.1, 0.26),
        rand(0.8, 1.35),
        4.2,
        1.4,
        0.8,
        k * 0.28 + rand(0, 0.08),
      );
    }
  }

  /** Glancing along a rock face: snow knocked loose on the side the wall is on. */
  scrape(ps) {
    const p = ps.position;
    const v = ps.velocity;
    const hf = this.hf;
    const cx = Math.cos(ps.heading);
    const cz = Math.sin(ps.heading);
    // The wall is whichever side of the board the ground is higher on.
    const side = hf.height(p.x + cx * 1.2, p.z + cz * 1.2) > hf.height(p.x - cx * 1.2, p.z - cz * 1.2) ? 1 : -1;
    const wx = cx * side;
    const wz = cz * side;
    // Level plane under the board: the rider's own ground normal may be the face itself.
    const count = this.amount(20);
    for (let i = 0; i < count; i++) {
      const out = rand(0.2, 2.2); // away from the wall, so it isn't buried in it
      this.puffs.spawn(
        p.x + wx * rand(0.1, 0.5) + rand(-0.3, 0.3), p.y - 0.5, p.z + wz * rand(0.1, 0.5) + rand(-0.3, 0.3),
        0, 0, rand(0.7, 1.5),
        v.x * rand(0.35, 0.7) - wx * out, rand(0.4, 2.6), v.z * rand(0.35, 0.7) - wz * out,
        rand(0.08, 0.19), rand(0.45, 0.85), 4, 2.2,
      );
    }
  }

  dispose() {}
}
