// Headless physics check. Autopilots ride N seeds through the real props and report
// speeds, airs, landing impacts (cliff and ledge drops separately), prop bumps and the
// slowest speed after the start (a calm runner must never stall or stop).
//
// Riders:  track = follows the track (and lines up kickers)
//          lazy  = understeers: reacts late and only half as hard (misses bends)
//          none  = never steers (rides straight down the fall line)
// It also scans every run for height steps (h must be continuous).
// Run: npm run sim  (optional: node scripts/sim.mjs <seeds> <metres> <riders,comma,separated>)
import * as THREE from 'three';
import { Heightfield } from '../src/world/heightfield.js';
import { Obstacles } from '../src/world/obstacles.js';
import { Player } from '../src/player/player.js';
import { WORLD } from '../src/config.js';
import { LOW } from '../src/quality.js';
import { clamp } from '../src/core/math.js';

const seeds = Number(process.argv[2] || 12);
const meters = Number(process.argv[3] || 2500);
const riders = (process.argv[4] || 'track,lazy,none').split(',');
const quality = LOW; // the mobile tier's prop budgets (colliders are what matter here)
const mat = new THREE.MeshBasicMaterial();
const mats = { tree: mat, rock: mat };
const pct = (a, q) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * q))] : 0);

function ride(pilot) {
  const st = { airs: 0, bumps: 0, maxImpact: 0, maxAt: '', maxSpeed: 0, maxAir: 0, minSpeed: Infinity, minAt: '', tricks: 0, byTrick: {} };
  const impacts = [], cliff = [], ledge = [];
  let offTrack = 0, total = 0, stalls = 0, sumSpeed = 0, steps = 0;
  const sectionKm = {};
  for (let seed = 1; seed <= seeds; seed++) {
    const hf = new Heightfield(seed * 7919);
    const obstacles = new Obstacles(new THREE.Scene(), hf, quality, mats);
    const p = new Player(hf, obstacles);
    p.reset(0);
    const slots = obstacles.slots;
    const nk = {}, lg = {};
    let t = 0, touching = false, lastD = 0, lagSteer = 0;
    while (p.distance < meters && t < 900) {
      const d = -p.pos.z;
      // Keep props populated around the rider, like Terrain does.
      const k0 = Math.floor(d / WORLD.chunkLength) - 1;
      for (let k = k0; k < k0 + slots; k++) {
        const s = ((k % slots) + slots) % slots;
        if (obstacles.slotK[s] !== k) obstacles.populate(s, k);
      }
      let steer = 0;
      if (pilot !== 'none') {
        const look = 22;
        const k = hf.nextKicker(d, nk);
        const targetX = pilot === 'track' && k && k.d0 - d < 90 && k.d0 - d > 0 ? k.x : hf.centerX(d + look);
        const want = clamp((Math.atan2(targetX - p.pos.x, look) - p.heading) * 3, -1, 1);
        if (pilot === 'lazy') {
          lagSteer += (want * 0.45 - lagSteer) * Math.min(1, (1 / 60) * 2.5); // late and half-hearted
          steer = lagSteer;
        } else steer = want;
      }
      p.update(1 / 60, { steer, action: false });
      t += 1 / 60;
      const sp = p.snapshot.speed;
      st.maxSpeed = Math.max(st.maxSpeed, sp);
      if (t > 5) {
        sumSpeed += sp;
        steps++;
        if (sp < 3) stalls++;
        if (sp < st.minSpeed) {
          st.minSpeed = sp;
          st.minAt = `seed ${seed} d ${d.toFixed(0)} ${hf.sectionName(d)}`;
        }
      }
      const dd = d - lastD;
      lastD = d;
      const sec = hf.sectionName(d).split('/')[0];
      sectionKm[sec] = (sectionKm[sec] || 0) + dd / 1000;
      total += dd;
      if (Math.abs(p.pos.x - hf.centerX(d)) > WORLD.trackHalfWidth + 6) offTrack += dd;
      if (p.events.bumped && !touching) st.bumps++;
      touching = p.events.bumped;
      if (p.events.trick) {
        st.tricks++;
        st.byTrick[p.events.trick] = (st.byTrick[p.events.trick] || 0) + 1;
      }
      if (p.events.landed) {
        st.airs++;
        const im = p.events.landImpact;
        impacts.push(im);
        if (im > st.maxImpact) {
          st.maxImpact = im;
          st.maxAt = `seed ${seed} d ${d.toFixed(0)} ${hf.sectionName(d)} air ${p.airTime.toFixed(2)}`;
        }
        const lip = hf.nextCliff(d - 200);
        const l = hf.ledgeAt(d, lg);
        if (lip >= 0 && d > lip && d < lip + 200) cliff.push(im);
        else if (l && p.airTime > 0.6 && Math.abs(d - l.dc) < 60) ledge.push(im);
      }
      if (p.stateName === 'air') st.maxAir = Math.max(st.maxAir, p.airTime);
    }
    if (p.distance < meters) console.log(`  ${pilot} seed ${seed}: only reached ${p.distance.toFixed(0)} m in ${t.toFixed(0)} s`);
    obstacles.dispose();
  }
  for (const a of [impacts, cliff, ledge]) a.sort((x, y) => x - y);
  const kmh = (v) => (v * 3.6).toFixed(0);
  console.log(`[${pilot}] avg ${kmh(sumSpeed / steps)} km/h | slowest after start ${kmh(st.minSpeed)} km/h (${st.minAt}) | time under 11 km/h ${(stalls / 60).toFixed(1)} s`);
  console.log(`  off the track ${((100 * offTrack) / total).toFixed(0)}% of the distance | prop bumps ${st.bumps}`);
  console.log(`  airs ${st.airs} | longest ${st.maxAir.toFixed(2)} s | landing impact median ${pct(impacts, 0.5).toFixed(1)} p95 ${pct(impacts, 0.95).toFixed(1)} max ${st.maxImpact.toFixed(1)} m/s (${st.maxAt})`);
  console.log(`  tricks ${st.tricks} of ${st.airs} airs (${((100 * st.tricks) / Math.max(1, st.airs)).toFixed(0)}%) | ${Object.entries(st.byTrick).map(([k, v]) => k + ' ' + v).join(', ')}`);
  console.log(`  cliff landings ${cliff.length} median ${pct(cliff, 0.5).toFixed(1)} max ${(cliff[cliff.length - 1] || 0).toFixed(1)} | ledge drops ${ledge.length} median ${pct(ledge, 0.5).toFixed(1)} max ${(ledge[ledge.length - 1] || 0).toFixed(1)} m/s`);
  return sectionKm;
}

let km;
for (const r of riders) km = ride(r);
console.log('km by section (last rider): ' + Object.entries(km).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', '));

// Continuity: h must have no steps. A step shows up as a second difference far larger
// than any real curvature (the sharpest are cliff faces, ledge edges and kicker edges,
// ~0.03 m at e = 0.1). Scanned with a fresh heightfield in reverse order, so
// cache-dependent results would show too.
let jumps = 0;
for (let seed = 1; seed <= seeds; seed++) {
  const scan = new Heightfield(seed * 7919);
  const e = 0.1;
  for (let d = meters; d > 1; d -= 2 * e) {
    const cx = scan.valleyX(d);
    for (let u = -70; u <= 70; u += 7) {
      const x = cx + u;
      const h = scan.height(x, -d);
      const sd = Math.abs(scan.height(x, -(d + e)) - 2 * h + scan.height(x, -(d - e)));
      const su = Math.abs(scan.height(x + e, -d) - 2 * h + scan.height(x - e, -d));
      if (sd > 0.08 || su > 0.08) {
        jumps++;
        if (jumps < 4) console.log(`  seed ${seed}: height step at d ${d.toFixed(1)} u ${u} (${sd.toFixed(3)}, ${su.toFixed(3)}) ${scan.sectionName(d)}`);
      }
    }
  }
}
console.log(`height steps (discontinuities): ${jumps}`);
