// Headless physics check. An autopilot rides N seeds through the real props and
// reports top speed, air time, landing impacts, prop bumps and the slowest speed
// after the start (a calm runner must never stall or stop).
// Run: npm run sim  (optional: node scripts/sim.mjs 20 3000)
import * as THREE from 'three';
import { Heightfield } from '../src/world/heightfield.js';
import { Obstacles } from '../src/world/obstacles.js';
import { Player } from '../src/player/player.js';
import { WORLD } from '../src/config.js';
import { clamp } from '../src/core/math.js';

const seeds = Number(process.argv[2] || 12);
const meters = Number(process.argv[3] || 2500);
const quality = { chunksBehind: 1, chunksAhead: 5, treesPerChunk: 26, rocksPerChunk: 9 };
const mat = new THREE.MeshBasicMaterial();
const mats = { tree: mat, rock: mat };

let airs = 0, bumps = 0, touching = false, maxImpact = 0, maxSpeed = 0, maxAir = 0, minSpeed = Infinity;
let minAt = "", maxAt = "";
let jumps = 0;
const impacts = [];
const cliffImpacts = [];
let cliffAir = 0;
const sectionKm = {};
let lastD = 0;
for (let seed = 1; seed <= seeds; seed++) {
  const hf = new Heightfield(seed * 7919);
  const obstacles = new Obstacles(new THREE.Scene(), hf, quality, mats);
  const p = new Player(hf, obstacles);
  p.reset(0);
  lastD = 0;
  const slots = obstacles.slots;
  const nk = {};
  let t = 0;
  while (p.distance < meters && t < 900) {
    const d = -p.pos.z;
    // Keep props populated around the rider, like Terrain does.
    const k0 = Math.floor(d / WORLD.chunkLength) - 1;
    for (let k = k0; k < k0 + slots; k++) {
      const s = ((k % slots) + slots) % slots;
      if (obstacles.slotK[s] !== k) obstacles.populate(s, k);
    }
    const k = hf.nextKicker(d, nk);
    const targetX = k && k.d0 - d < 120 ? k.x : hf.centerX(d + 20);
    const steer = clamp((Math.atan2(targetX - p.pos.x, 20) - p.heading) * 3, -1, 1);
    p.update(1 / 60, { steer, action: false });
    t += 1 / 60;
    maxSpeed = Math.max(maxSpeed, p.snapshot.speed);
    if (t > 5 && p.snapshot.speed < minSpeed) {
      minSpeed = p.snapshot.speed;
      minAt = `seed ${seed} d ${d.toFixed(0)} ${hf.sectionName(d)}`;
    }
    const sec = hf.sectionName(d);
    sectionKm[sec] = (sectionKm[sec] || 0) + (d - lastD) / 1000;
    lastD = d;
    if (p.events.bumped && !touching) bumps++;
    touching = p.events.bumped;
    if (p.events.landed) {
      airs++;
      impacts.push(p.events.landImpact);
      const lip = hf.nextCliff(d - 200);
      if (lip >= 0 && d > lip && d < lip + 200) {
        cliffImpacts.push(p.events.landImpact);
        cliffAir = Math.max(cliffAir, p.airTime);
      }
      if (p.events.landImpact > maxImpact) maxAt = `seed ${seed} d ${d.toFixed(0)} ${hf.sectionName(d)} air ${p.airTime.toFixed(2)}`;
      maxImpact = Math.max(maxImpact, p.events.landImpact);
    }
    if (p.stateName === 'air') maxAir = Math.max(maxAir, p.airTime);
  }
  // Continuity: h must have no steps. A step shows up as a second difference far
  // larger than any real curvature (the sharpest are cliff faces and kicker edges,
  // ~0.03 m at e = 0.1). Scanned with a fresh heightfield, in a different order than
  // the ride sampled it, so cache-dependent results would show too.
  const scan = new Heightfield(seed * 7919);
  const e = 0.1;
  for (let d = meters; d > 1; d -= 2 * e) {
    const cx = scan.centerX(d);
    for (let u = -60; u <= 60; u += 10) {
      const x = cx + u;
      const h = scan.height(x, -d);
      const sd = Math.abs(scan.height(x, -(d + e)) - 2 * h + scan.height(x, -(d - e)));
      const su = Math.abs(scan.height(x + e, -d) - 2 * h + scan.height(x - e, -d));
      if (sd > 0.06 || su > 0.06) {
        jumps++;
        if (jumps < 4) console.log(`seed ${seed}: height step at d ${d.toFixed(1)} u ${u} (${sd.toFixed(3)}, ${su.toFixed(3)}) ${scan.sectionName(d)}`);
      }
    }
  }
  if (p.distance < meters) console.log(`seed ${seed}: only reached ${p.distance.toFixed(0)} m in ${t.toFixed(0)} s`);
  obstacles.dispose();
}
impacts.sort((a, b) => a - b);
const med = impacts.length ? impacts[impacts.length >> 1] : 0;
console.log(`top speed ${(maxSpeed * 3.6).toFixed(0)} km/h | slowest after start ${(minSpeed * 3.6).toFixed(0)} km/h`);
console.log(`airs ${airs} | longest ${maxAir.toFixed(2)} s | landing impact median ${med.toFixed(1)} max ${maxImpact.toFixed(1)} m/s`);
cliffImpacts.sort((a, b) => a - b);
console.log(`slowest at ${minAt} | hardest landing at ${maxAt}`);
console.log(
  `cliff landings ${cliffImpacts.length} | impact median ${(cliffImpacts[cliffImpacts.length >> 1] || 0).toFixed(1)} max ${(cliffImpacts[cliffImpacts.length - 1] || 0).toFixed(1)} m/s | longest cliff air ${cliffAir.toFixed(2)} s`
);
const types = {};
for (const [k, v] of Object.entries(sectionKm)) types[k.split('/')[0]] = (types[k.split('/')[0]] || 0) + v;
console.log('km by section: ' + Object.entries(types).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', '));
console.log(`height steps (discontinuities): ${jumps}`);
console.log(`prop bumps ${bumps} (autopilot steers for kickers, not around props)`);
