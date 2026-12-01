# Downhill — Dev notes

## Session 1 (2026-12-01): first playable draft

### What was built

**Repo:** Vite 8 + Three.js r187 (npm, no CDN) + vite-plugin-pwa 2. Static build,
Vercel config with cache headers, generated icons (192, 512, maskable 512,
apple-touch 180, favicon), iOS meta tags, safe-area insets.

**World**
- `world/heightfield.js`: the whole slope is one pure function `h(x, z)` of a 32-bit
  seed: base gradient 0.30, long rolls, a half-pipe gully whose centre meanders,
  value-noise bumps, kickers (one per 220 m cell, 85% chance) and roller sections.
  Physics, terrain meshes, prop placement and the camera all sample it, so they
  can't disagree. Feature params live in a fixed 16-entry direct-mapped cache.
- `world/terrain.js`: ring buffer of chunk meshes (64 m x 220 m). Chunk `k` always
  lives in slot `k mod count`; recycling rewrites that slot's vertex buffers in
  place (one rebuild per frame max, ~1.5-3 ms on desktop). Shared index buffer,
  columns dense in the middle and sparse on the far walls, normals from the height
  grid with a 1-vertex border (seamless), slope-based vertex colours.
- `world/obstacles.js`: one InstancedMesh for trees and one for rocks, a fixed
  block of instances per chunk slot. Circle colliders per slot; colliders are
  skipped when the rider is above the prop (you can jump over rocks). Corridor
  density ramps up over the first 3 km; kickers, their run-in and the landing lane
  stay clear.

**Player** (`player/`): state machine with `ride`, `air`, `crash`, at a fixed
120 Hz step.
- Ride: horizontal speed from `g*s/(1+s^2)` minus linear + quadratic drag (settles
  at ~100 km/h on the base slope), carving costs speed, gravity swings the nose
  toward the fall line (keeps you in the gully), heading is clamped to ±77° from
  downhill.
- Launch: each step compares a ballistic prediction with the next ground height.
  If the ground fell away faster than gravity, you're airborne. No "jump zones".
- Air: ballistic with light air steering. Landing compares the velocity along the
  slope normal with `PHYS.crashImpact` (11 m/s). Airs under 0.22 s count as bumps.
- Crash: tumble and slide for 1.4 s, then the crash screen.

**Art** (stand-in `docs/ART_STYLE.md`; see "Open questions"): sky dome shader,
fog matched to the horizon, hemisphere + sun with a texel-snapped follow shadow,
Lambert materials, low-poly rider with lean / crouch / tumble, trees, rocks.
All four FX steps are done: carve trail (ring-buffer ribbon, distance fade in the
shader), snow puffs (point pool, procedural sprite), speed FOV, wind streaks.

**Camera:** damped chase toward a point behind and above along the direction of
travel; it never goes below the snow at its own position or along the sight line.
Aspect-aware: portrait screens get a minimum 60° horizontal FOV and a little
extra height.

**Quality tiers** (`quality.js`): mobile = DPR ≤ 1.5, no AA, 1024 PCF shadow in a
±16 m frustum, terrain doesn't cast, fewer chunks/props/particles, plus adaptive
resolution (DPR steps down by 0.25 when frames stay over 20 ms for 2 s). Desktop
= DPR ≤ 2, AA, 2048 soft shadows over ±34 m. Override with `?q=low|high`.

**Tooling:** `npm run sim` (headless autopilot over 12 seeds), `?debug` overlay.

### Verified this session
- Desktop dev build in the browser: start, carve, kicker launch from the
  physics, 1.66 s air with a safe landing (7.9 m/s impact), tree crash, crash
  screen with new best, best saved to localStorage, restart with a new seed.
- Emulated phone (375x812, touch UA): mobile tier picked; tap starts; drag
  steering is relative, clamped, and reverses immediately; drags never ollie.
- Production build: service worker activates and precaches all 10 app files;
  with the server stopped, a reload serves the game from the cache.
- Sim (20 seeds, 2.5 km, autopilot hits every kicker flat out): median landing
  6.6 m/s, max 10.9; 3/20 runs crash on the biggest lips; longest air 1.93 s.

### Not verified / stubbed
- **Real-phone frame rate.** The 60 fps target has not been measured on a
  device. First thing next session: open `?debug` on a mid-range Android and an
  iPhone and read the fps / draw calls / chunk time line. Expected costs: ~25k
  triangles of terrain + ~10k of props, ~20 draw calls + shadow pass.
- iOS install: `display: fullscreen` falls back to standalone on iOS (Apple
  limitation); the status bar is translucent via the meta tag. Not tested on a
  device.
- No audio, no pause menu (by design for this draft), no rails or park features.
- Long runs: positions are absolute world coordinates in float32. That's fine
  for tens of km; past ~50 km, add origin rebasing (shift everything back by
  `k*L` when the player crosses a threshold).
- Physics isn't interpolated for rendering. At 120 Hz physics this is invisible
  at 60 Hz; on 90/144 Hz screens a small judder may show. Add interpolation if it
  does.
- `npm audit` reports 4 moderate advisories in workbox-build's `glob`/`minimatch`
  (build-time only; nothing ships to the browser). Recheck when vite-plugin-pwa
  updates.

### Open questions
- **ART_STYLE.md**: the original wasn't included in the session-1 brief, so
  `docs/ART_STYLE.md` is a stand-in with the same sections. Drop the real one in
  and reconcile `src/art/palette.js` (all colours) and `LIGHT` (intensities, sun
  direction). Nothing else hard-codes a colour.

## Next sessions

1. **Device pass** (short): measure `?debug` on 2 phones, tune the `LOW` tier
   (terrain segments, props per chunk, shadow extent) until 60 fps holds with
   headroom. Consider spreading a chunk rebuild over 2 frames if `chunk ms` spikes.
2. **Feel pass:** tune with `npm run sim` + playtests: steering response,
   fall-line pull, ollie height, crash threshold. Add a small landing
   "perfect / sketchy" feedback (camera kick, puff size) driven by `landImpact`.
3. **Audio:** wind (pitch/volume by speed), carve hiss by |steer|, landing thump,
   crash. WebAudio, generated or tiny compressed files (precached).
4. **Wingsuit + parachute:** add `player/states/wingsuit.js` and `parachute.js`.
   Transitions: `air` -> `wingsuit` on action after N s of air (or off cliff
   features), `wingsuit` -> `parachute` on action, `parachute` -> `ride` on touchdown.
   Each state only implements `enter/step/exit`; the snapshot already carries
   `state`, so the rider mesh and camera can branch on it. Terrain needs cliff
   drops / gaps to make flight meaningful (new feature type in `heightfield.features`).
5. **Park features:** rails and boxes as instanced props with a `grind` state
   (snap to the rail line, balance input). Collider type 2 in `obstacles.js`.
6. **Polish:** score multipliers for air time / near misses, a ghost of the best
   run, haptics on landing (`navigator.vibrate` where available).
