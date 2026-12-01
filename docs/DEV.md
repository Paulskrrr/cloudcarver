# Cloudcarver — Dev notes

The game was called "Downhill" in the first two passes (commit history); it was
renamed to Cloudcarver in session 1c. The best score moved from the localStorage key
`downhill.best` to `cloudcarver.best` (migrated on first read).

## Design pillars

- **Calm endless runner.** No fail state: no crash, no game over, no restart. Landings
  always succeed (impact only drives the landing compression and puff size), and props
  deflect the rider along their tangent at nearly full speed. Score = distance; the best
  is saved every 2 s and when the page is hidden.
- **Art:** [docs/ART_STYLE.md](ART_STYLE.md) (Astroneer-like pastel, matte PBR,
  smooth sculpted low-poly). All colours live in `src/art/palette.js`.
- **60 fps on a mid-range phone** via quality tiers (`src/quality.js`).
- **Phones play in landscape only.** Design, layout and performance budgets assume a
  wide landscape screen (~2.2:1). Portrait is not a supported way to play on a phone:
  - Manifest `orientation: landscape` locks installed PWAs on Android.
  - In an Android browser tab, the first tap requests fullscreen and calls
    `screen.orientation.lock('landscape')` (browsers only allow it in fullscreen,
    from a user gesture).
  - iOS has no orientation lock (Safari or home-screen app), so a portrait touch
    screen shows a "Turn your phone sideways" prompt (`#rotate`, CSS media query) and
    `main.js` pauses the ride and drops taps until the phone is turned.
  - The camera caps the horizontal FOV at 92° (`CAMERA.maxHFov`) so wide phones don't
    go fisheye; the portrait framing code only serves narrow desktop windows.
  - Any new UI must fit a ~390 px tall landscape viewport inside the safe areas.

## Architecture

```
src/
  main.js            renderer (ACES, sRGB), loop, resize, adaptive resolution
  game.js            title -> playing; wires world, player, visuals, HUD
  config.js          PHYS / WORLD / CAMERA tunables
  quality.js         mobile / desktop tiers (?q=low|high)
  core/              math helpers, seeded RNG + value noise
  world/
    heightfield.js   the slope as a pure function h(x, z) of a seed: section sequence
                     (slope, width, ground), gully, ridges, spines, cliffs, kickers,
                     rollers. Physics, meshes, props and camera all sample it.
    terrain.js       ring buffer of chunk meshes bent along the centreline; colour
                     from normal.y
    obstacles.js     instanced pines + boulders, soft circle colliders
  player/
    player.js        state machine + shared body; deflectOffProps()
    states/ride.js   slope gravity - drag - carve cost; launches when the ground
                     drops away faster than gravity
    states/air.js    ballistic; always lands
  art/               palette, shared materials (+ Fresnel rim), sky, lighting,
                     rider, prop geometry, kicker lip trim
  camera/            spring-damped chase camera (sway, speed FOV, portrait framing)
  fx/                carve ribbon, snow puff pool (snowPuffs) + what spawns it
                     (snowEffects), wind streaks
  input/             keyboard + touch
  ui/                HUD, start screen, best-distance storage
```

**Module contract.** Every visual module is a class with `constructor(scene, ...)`,
`update(dt, playerState)`, optional `reset()`, and `dispose()`. `playerState` is the
read-only snapshot `Player` writes each frame: `{ state, position, velocity, normal,
heading, steer, speed, speedFrac, grounded, airTime, stateTime, distance, events }`,
where `events` holds one-frame flags `launched, landed, landImpact, ollie, bumped`.
Visuals never write to the player.

**State machine.** States implement `enter(arg)`, `step(dt, steer, action)`,
`exit()`. Physics runs at a fixed 120 Hz. To add a state (wingsuit, parachute,
grind), add a class in `player/states/`, register it in `Player.states` and add
the transition.

**No memory growth.** Terrain chunk `k` lives in slot `k mod count` and is rewritten
in place; props use a fixed instance block per slot; trail, puffs, streaks and kicker
trims are fixed pools; heightfield feature params use a 16-entry direct-mapped cache.

## World design (heightfield)

Everything is a pure function of the seed, sampled by physics, meshes, props and camera.
Session 2a's first pass (gentle sections, wide blends) rode like one long straight
hill. The playtest verdict was "boring: no fall-offs, no real slope changes, no curves
you have to steer". This version is built around that.

**Valley vs track.** Two centrelines:
- The **valley** (`valleyX`) wanders gently: broad, nearly flat floor (half-width
  48 m x width), walls, spines, far peaks. The terrain mesh rows follow it.
- The **track** (`centerX`) zig-zags across the valley floor between seeded waypoints
  140 m apart (`_wpBase`: mostly alternating sides, up to the section's `swing`, 20-42 m).
  Smoothstep between waypoints gives S-bends up to ~40 deg off the fall line. Gravity
  (fall-line pull) wants you straight down, so you have to carve to hold the line. The
  track is a groomed ribbon (clean cream; the snow either side is slightly shaded and
  wind-rippled), worn in only 0.5 m so its banks don't steer you. Most pines line its
  edges, so bends read at speed. Kickers sit on the track where it runs near the
  fall line.

**Ledge passages** (`_ledgePlan`, every third bend). A rider who doesn't carve keeps
going straight, near the bend's x. For a ledge, the waypoint after next is placed
beyond that line, so the track swings away and then comes back *under* it. On the
straight-line side of the track the ground rises into a bench (7-11 m above the track).
It starts rising only once the track is 18 m away, so the rider who missed the bend is
already on top. Its edge is a ~40 deg, 12 m wide face (narrower faces alias badly on
the mesh when they run diagonally). Miss the bend and you ride across the bench and
fly off the edge back onto the track. Carve it and you ride under a rock wall.
Planning is pure: candidates are j % 3 == 0 and the forced waypoint is j+2, so no plan
ever reads a forced waypoint. No ledges in cliff zones, and no step where you land.

**Drops.**
- *Steps* (~1 per km): 4-8 m smoothstep drops over 18 m across the valley. At speed
  you pop off the top and land on the pitch.
- *Cliff bands* (~0.45 per km): a 9-14 m rock face, a landing that follows the flight
  path of a rider at 31 m/s (slower riders meet it at a shallow angle), and a run-out.
- *Roll-overs:* the section slope changes over only 40 m (`slopeBlend`), so a flat
  (0.15) into a steep (0.5) is a convex roll you can float off.
All are folded into the exact prefix sum, so later sections start at the right
height.

**Sections** (280 m): cruise, steep, flat, basin (wide, big swings), gorge (narrow,
full-height rocky walls, nearly straight), cliff. Each has a ground type (groomed,
powder, moguls, rocky) with subtle drag/grip. Width and the other params blend over
100 m, slope over 40 m. Inside a section, the integral of `lerp(s0, s1, smoothstep(t/B))`
is `s0 t + (s1 - s0)(B Q(t/B) + max(0, t - B))` with `Q(x) = x^3 - x^4/2`, and it
telescopes over whole sections to a prefix sum of section drops (`_prefix`, memoised,
quantised to 1/4096 so it's bit-exact).

**Rock faces are walls** (`ride.js`): if the ground ahead climbs steeper than
`PHYS.wallSlope` (0.9), the rider glances off along the face instead of riding up it.
Without this, drifting into a ledge face from below flung riders 5-10 s into the sky.

**Cache hazards.** Sections, waypoints, kickers and rollers each live in a 16-entry
direct-mapped cache, and a lookup can evict a slot another caller still holds.
`height()` copies cliff params into locals right after `_blend`, and reads waypoint and
ledge data before features run. Features that reach into a neighbouring cell (the
kicker park lane's run-in) must look that cell up. The park lane must not depend on the
section, or h steps at section boundaries. `_blend` and `_track` memoise the last d
(a terrain row shares one d), which made chunk builds faster than before the rework.

**Sim** (`npm run sim`): three riders, `track` (follows it), `lazy` (late, half-hearted
steering) and `none` (never steers). It reports speeds, time under 11 km/h,
off-track share, airs, landing impacts (cliff and ledge separately) and prop bumps,
and scans every run for height steps with a second difference at e = 0.1 m.

## Art spec: implementation notes and deviations

Implemented: palette and finishes (§2), shared materials with a Fresnel rim on the
terrain (§2), 3-stop sky dome and `FogExp2` in the horizon colour (§3), the lighting
rig with the spec's colours and intensities and a texel-snapped follow shadow (§3),
terrain colour from `normal.y` with terracotta / slate-violet rock below 0.65 (§4),
pines with rounded snow-cap "frosting", flat-shaded boulders (§4), coral kicker
ramps with emissive cyan lip strips (§4), a toy-like capsule rider with glossy goggles
and board base (§4), carve ribbon from the active edge, instanced icosahedron snow
puffs that scale to 0, spring camera with carve sway and +8° speed FOV (§5).

Deviations, on purpose:
- **Shadow filtering:** `PCFSoftShadowMap` was removed in three r180+ (it warns and
  falls back). We use `PCFShadowMap` (soft-filtered now) with `shadow.radius`.
- **Mobile tier** (per the performance requirement): antialiasing off, DPR ≤ 1.5,
  1024 shadow map in a ±16 m frustum, terrain doesn't cast shadows, fewer props and
  particles. Desktop follows the spec (AA, 2048 shadows).
- **Sun direction** isn't specified beyond "low across the slope": ~34° from the right.
- **Not in the spec palette:** trunk brown, board-base slate and visor navy (in
  `palette.js`, marked). Wind streaks were in the original brief, so they stay, toned down.
- **Snow puffs** also appear on ollies, prop brushes and just after take-off, not only
  on carves and landings (§5).
- **Snow puffs** have a little cream emissive (0.35): small matte spheres are mostly
  seen from their shaded side and otherwise read as grey gravel.
- Not yet built from the spec: rails, gates, mustard markers, ice patches (glossy),
  cyan "boost" emissives.

## History

### Session 1 (2026-12-01): first playable draft
Repo, PWA, heightfield, chunked terrain, props, ride/air/crash state machine, stand-in
art, FX, quality tiers, sim. Kicker tuning found and fixed a terrain step at the end of
landing zones (see git history).

### Session 1b (2026-12-01): calm runner + art spec
- Removed every wipeout: crash state, crash screen and restart are gone; landings
  always stick; props deflect (`Player.deflectOffProps`, `Obstacles.resolve`).
  A head-on hit picks the downhill tangent so you never stall against a trunk.
- Applied the real art spec (above). Pines trimmed to ~170 triangles each.
- Verified in the browser: desktop ride, carve, kicker approach with coral ramp and
  cyan lip; emulated phone (mobile tier, ~100k triangles incl. shadows, 41 draw calls,
  touch tap / drag). `npm run sim`: 12 seeds x 2.5 km, slowest speed after start
  58 km/h, all landings soft, 146 prop deflections, no stalls.
- PWA config unchanged except colours; offline reload was verified in session 1.

### Session 1c (2026-12-01): rename to Cloudcarver
Title, logo, manifest name, iOS home-screen title, package name, README, debug handle
(`window.__cloudcarver` with `?debug`), localStorage key (with migration).
Fixed: the kicker-lip trim pool used `-1` as its "empty slot" marker, which is also
the first real cell index at the start of a run, so one slot kept its identity matrix
and drew a stray cyan capsule at the start point. Now uses a non-reachable sentinel
and zero-scales every slot at construction.

### Session 1d (2026-12-01): landscape-only on phones
Manifest locked to landscape, rotate prompt + pause in portrait, Android fullscreen
orientation lock on first tap, horizontal FOV cap for wide screens. Checked in an
emulated 375x812 portrait phone (prompt shown, ride paused, tap dropped) and an
844x390 landscape phone (hFOV 92°, title fits, 41 draw calls, ~104k triangles).
Not verifiable in the emulator: the Android fullscreen/lock path and iOS behaviour.

### Session 2a (2026-12-01): map shape and gameplay
Sections (cruise / steep / flat / bowl / gully / cliff) with grounds (groomed /
powder / moguls / rocky), side ridges, wall spines, far-wall skyline, stronger
meanders with the mesh bent along the centreline, and cliff bands with a
flight-path landing (see "World design" above). Props follow section width and
density, and keep clear of cliff landings. Physics: subtle ground drag/grip.
Kicker lips are gentler on steep sections, and kickers stay near the centre in tight gullies.

Also fixed (found by the sim): `deflectOffProps` paid the 0.96 speed cost on every
120 Hz step of contact, so a rider wedged between two corridor rocks dropped to 0. Now
it pays once per touch, and contact lasting over 0.2 s (`PHYS.wedgeTime`) is a wedge:
props are ghosted for 0.35 s so no pocket can trap the rider.

`npm run sim`, 12 seeds x 2.5 km: slowest after start 59 km/h (start section;
flats bottom out ~70), top horizontal speed capped at 32 m/s (the reported 143 km/h
is 3D speed falling off a cliff), 118 airs, longest 2.27 s, landing impact median
6.3 / max 10.7 m/s (before: 6.6 / 11.6), 8 cliff landings median 7.8 / max 9.6 m/s,
0 height steps. 12 x 6 km: 19 cliff landings max 9.6, all landings ≤ 11.0.
Heightfield cost is ~2x the old one; a mobile-tier chunk builds in ~1.1 ms on an
M-series Mac. Ridden in the browser: cliff approach, flight and landing, a tight rocky
gully, an open powder bowl, a mogul section with a side ridge.

### Session 2b (2026-12-01): map rework after playtest
Playtest of 2a: "strong under-delivery: no sudden fall-offs, no significant slope
change, no feeling of moving to the next passage, no curves you have to steer, just a
straight hill." Rebuilt as above: valley vs zig-zag track, ledge passages, steps,
bigger and more frequent cliff bands, 40 m slope blends (roll-overs), gorges with
full-height walls, track readability (groomed ribbon, rippled off-piste, tree-lined
edges), rock faces as walls in the physics, memoised rows.

Per km: ~2.5 bends with 40 m+ swings, ~1 step, ~0.45 cliff bands, ~0.4 ledge
passages, ~1.5 kickers. `npm run sim` (12 seeds x 2.5 km): no rider stalls (slowest
after start: track 54, lazy 44, none 51 km/h; 0 s under 11 km/h). The no-steer rider
is off the track 52% of the time and drops off ledges (median impact ~13 m/s). Track
rider: landing median 6.7, p95 12.6, max 13.4 m/s. Cliff landings max ~13; the biggest
no-steer drops reach 15-17 m/s, by design: big drops land heavy, and impact only
drives the landing squash and puffs. 0 height steps. Mobile-tier chunk build 0.7 ms
median on an M-series Mac (was 1.1 ms before the map work). Ridden in the browser: a
bend into a ledge passage (tree-lined track, bench rising), the overshoot line off the
ledge (7.6 m above the track mid-flight), the rock wall from below, an 8 m step and a
gorge.

### Session 2c (2026-12-01): effects pass
Only `src/fx/`, `game.js` wiring and pool sizes in `quality.js` changed.

- **`snowPuffs.js` is now just the pool.** `spawn(x, floor, z, gx, gz, h, ...)`: each
  puff carries the ground plane it started on and integrates its height above that
  plane, so spray follows the slope and settles without heightfield calls. Per-puff
  gravity, drag, squash and start delay; quick swell, then `1 - u^2` down to 0. Puffs
  shrink out within 1.4-4.2 m of the camera. Live puffs are kept packed, so only they
  are drawn (an idle pool costs no draw call). The welded icosphere has 42 vertices
  (was 240) at the same 80 triangles.
- **`snowEffects.js` decides what spawns** (list it before the pool in `visuals`):
  carve spray off the active edge (|steer| x speed), ollie pop, a thin shed from the
  board 0.22-0.75 s into any air, landing ring + billow scaled by `landImpact` and
  airtime (cliffs), and a contact puff on `bumped`, with snow sliding off pines.
- **Ground reaction:** looseness = `hf.groundDrag` mapped from groomed (0) to powder
  (1) drag in `WORLD.grounds`, so retuning drag also retunes spray (and trail width).
- **Coupling to watch:** events don't say what was bumped, so `findProp` reads
  `Obstacles.colliders` / `colliderCount` (x, z, radius, topY; stride 4). A collider
  standing over 2.3 m above the snow counts as a pine. Update it if that layout changes.
- Carve ribbon: soft edges, eased head, narrowing tail. Wind streaks: feathered at both
  ends, eased in over ~1 s, fewer of them.
- Tiers: `particles` 160/400 -> 220/560, `puffDensity` 0.75/1, `streaks` 36/80 -> 28/60.

After rebasing onto the reworked map: landings scale in two tiers (`power` up to
~9.5 m/s, `huge` from 9.5 to 16.5 m/s: wider, taller burst plus a second ring); a
`bumped` with no prop nearby is a rock-face glance and gets its own puff; untracked snow
(`1 - hf.trackWeight`) counts as loose.

`?q=low` at 844x390, scripted 90 s rides (seeds 23757 and 1234, plus one with full-lock
slaloming and constant ollies), map `c012f52` before -> after the effects: draw calls
42 max both; triangles avg ~102k -> ~97k, max 108.1k -> 107.3k; peak live puffs 160 of
160 (pool saturated) -> 150 of 220. All FX updates together went from ~0.003 to
~0.005 ms/frame on an M-series Mac. Fill cost of the larger puffs on a real phone is not
measured.

### Not verified
- **Real-phone frame rate.** Still the top open item: switching from Lambert to
  `MeshStandardMaterial` + ACES (per the spec) makes every pixel more expensive.
  Open `?debug` on a mid-range phone and read the fps line. If it's short, the
  first levers are DPR (adaptive already steps it down), shadow map size, and
  using Lambert for props on the mobile tier only.
- iOS install: `display: fullscreen` falls back to standalone on iOS.
- Floats: absolute world coordinates are fine for tens of km; add origin rebasing
  past ~50 km. Physics isn't interpolated for rendering (fine at 60 Hz).
- `npm audit`: 4 moderate advisories in build-time workbox dependencies only.

## Next sessions

1. **Device pass:** measure `?debug` on two phones; tune the `LOW` tier until 60 fps
   holds with headroom.
2. **Feel pass:** with `npm run sim` + playtests: steering response, fall-line pull,
   ollie height, deflection feel. A soft "flow" reward (gentle chime / sparkle) for
   long airs and clean carves fits the calm tone better than a scoring system.
3. **Audio:** wind by speed, carve hiss by |steer|, soft landing thump. WebAudio,
   precached.
4. **Park features from the spec:** mustard rails (a `grind` state), gates and markers,
   glossy ice patches, cyan boost strips.
5. **Wingsuit + parachute:** new states `wingsuit` (from `air` on action after N s)
   and `parachute` (from `wingsuit`), landing back into `ride`. Cliff bands exist now
   (`hf.nextCliff(d)` gives the lip); a wingsuit section would want a taller face.
6. **Map polish:** rock-band terraces on gorge walls still show some vertex-colour
   sawtooth. A graphics pass could add corduroy on the track, a lip highlight on
   ledge edges and step tops (a "drop ahead" cue), and a per-ground tint.
