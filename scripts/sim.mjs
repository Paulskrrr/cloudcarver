// Headless physics check: an autopilot rides N seeds and reports top speed, airs,
// landing impacts and crashes. Run: npm run sim  (optional: node scripts/sim.mjs 20 3000)
import { Heightfield } from '../src/world/heightfield.js';
import { Player } from '../src/player/player.js';
import { PHYS } from '../src/config.js';
import { clamp } from '../src/core/math.js';

const seeds = Number(process.argv[2] || 12);
const meters = Number(process.argv[3] || 2500);

let crashes = 0, airs = 0, maxImpact = 0, maxSpeed = 0, maxAir = 0, ollieAirs = 0;
const impacts = [];
for (let seed = 1; seed <= seeds; seed++) {
  const hf = new Heightfield(seed * 7919);
  const p = new Player(hf, null); // no obstacles: we test terrain physics only
  p.reset(0);
  const nk = {};
  let t = 0;
  while (p.distance < meters && t < 600) {
    const d = -p.pos.z;
    const k = hf.nextKicker(d, nk);
    const targetX = k && k.d0 - d < 120 ? k.x : hf.centerX(d + 20);
    const want = Math.atan2(targetX - p.pos.x, 20);
    const steer = clamp((want - p.heading) * 3, -1, 1);
    p.update(1 / 60, { steer, action: false });
    t += 1 / 60;
    maxSpeed = Math.max(maxSpeed, p.snapshot.speed);
    if (p.events.landed) {
      airs++;
      impacts.push(p.events.landImpact);
      maxImpact = Math.max(maxImpact, p.events.landImpact);
    }
    if (p.stateName === 'air') maxAir = Math.max(maxAir, p.airTime);
    if (p.events.crashed) {
      crashes++;
      console.log(`seed ${seed}: crash at ${p.distance.toFixed(0)} m (${p.states.crash.reason}) speed ${(p.snapshot.speed * 3.6).toFixed(0)} km/h`);
      break;
    }
  }
  // Ollie sanity: flat-ish ground ollie should give ~0.5-0.7 s air
  const hf2 = new Heightfield(seed);
  const q = new Player(hf2, null);
  q.reset(0);
  for (let i = 0; i < 60; i++) q.update(1 / 60, { steer: 0, action: false });
  q.update(1 / 60, { steer: 0, action: true });
  let air = 0;
  while (q.stateName === 'air' && air < 5) { q.update(1 / 60, { steer: 0, action: false }); air += 1 / 60; }
  ollieAirs += air;
}
impacts.sort((a, b) => a - b);
const med = impacts.length ? impacts[impacts.length >> 1] : 0;
console.log(`top speed ${(maxSpeed * 3.6).toFixed(0)} km/h | airs ${airs} | longest air ${maxAir.toFixed(2)} s`);
console.log(`landing impact median ${med.toFixed(1)} max ${maxImpact.toFixed(1)} m/s (crash > ${PHYS.crashImpact})`);
console.log(`ollie air avg ${(ollieAirs / seeds).toFixed(2)} s | crashes ${crashes}/${seeds}`);
