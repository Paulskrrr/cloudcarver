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
  fx/                carve ribbon, snow puffs, wind streaks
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

The run is a seeded **section sequence**. Section `k` covers
`d in [k*280, (k+1)*280)` (`WORLD.sectionLength`) and has a type and a ground:

| type   | slope | width | notes |
|--------|-------|-------|-------|
| cruise | 0.30  | 1.0   | the default; the first two sections are always cruise/groomed |
| steep  | 0.40  | 0.85  | runs at top speed; kicker lips are made gentler here |
| flat   | 0.17  | 1.15  | equilibrium ~70 km/h, never a stall; fewer corridor props |
| bowl   | 0.25  | 1.75  | open basin, flatter floor, scattered pines |
| gully  | 0.32  | 0.62  | tight, higher walls, 1.6x meanders, kickers pulled to centre |
| cliff  | 0.28  | 1.0   | one cliff band (never two in a row, none before 700 m) |

Grounds: **groomed** (smooth, drag x0.93, grip x1.08), **powder** (wind ripples,
lumpier, drag x1.06, grip x0.95), **moguls** (0.3 m staggered bumps every ~16 m),
**rocky** (rock-band terraces on the walls). Physics reads them through
`hf.groundAt(d)` (drag and turn-rate multipliers, kept subtle). Moguls and ripples
are smoothed out around kickers (`_parkLane`), and rollers skip mogul sections.

Neighbouring sections blend over the first 120 m of a section (`sectionBlend`) with a
smoothstep, for every parameter. The slope is integrated in closed form: inside a
section the integral of `lerp(s0, s1, smoothstep(t/B))` is
`s0 t + (s1 - s0)(B Q(t/B) + max(0, t - B))` with `Q(x) = x^3 - x^4/2`, and summed
over whole sections it telescopes to a prefix sum of section drops (`_prefix`). The
prefix sum is memoised by walking from the last answer; slopes and cliff drops are
quantised to 1/4096 so the sum is bit-identical whatever order it was walked in.

Other shape layers:
- **Centreline:** a long sweep (30 m, ~2.7 km) plus two meanders (18 m / 8 m) scaled
  per section. Terrain chunks centre each vertex row on `centerX(d)` so the mesh bends
  with the run and walls never fall off its ±110 m edge (normals correct for the
  row offset).
- **Cross-section:** `gully(u, W, wallK, rock)` widens/narrows with W; `rock`
  terraces the walls with a smooth staircase (`w - r P/2pi sin(2pi w / P)`), whose
  steep risers become rock-coloured bands through the normal-based colouring.
- **Side ridges:** a 12 m half-width berm next to the run on one side (max gradient
  ~0.5: a wall to carve up, not a ramp). An earlier version scaled with gully width
  and became a 6 m launch ramp in tight gullies (5 s airs).
- **Spines:** ridged value noise stretched down the fall line on the walls; the crest
  is `sqrt(v^2 + 0.01)` instead of `|v|` so it's rounded, not a crease.
- **Far walls:** +12..25 m rolling peaks near the mesh edge for a skyline.
- **Cliff bands** (`_cliff`): a 7-10 m rock face over 6 m, then a landing that
  follows the parabola of a rider at 31 m/s (`cliffDesignSpeed`). Anyone slower drops
  faster than the ground, so they touch down on it at a shallow angle; then a 60 m
  concave run-out back to the section slope. The lip wanders ±3.5 m across the
  valley. Continuous everywhere; the total drop is folded into the prefix sum so the
  next section starts at the right height. No kickers or rollers within the cliff
  zone, and `isKeepClear` keeps props off the run-in and landing (|u| < 42).

**Cache hazards.** All per-cell params live in 16-entry direct-mapped caches
(sections, kickers, rollers). A lookup can evict a slot another caller still holds:
`height()` copies the cliff params into locals right after `_blend`, and blended
params go into `this.b` (a scratch array), never read via cache indices later.
Features that reach into a neighbouring cell (the kicker park lane's 45 m run-in) must
also look up that cell, or h gets a step at the cell boundary.

**Sim checks** (`npm run sim`): besides speeds and landings it reports cliff
landings separately, km by section type, and scans each run for height steps with a
second difference at e = 0.1 m (anything > 0.06 m is a step; the sharpest real
features give ~0.03).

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
6. **Map polish:** moguls read faintly at 0.3 m on the desktop mesh; spines on the
   walls are coarse at the far-wall vertex spacing (5-7 m). A visual pass could add
   corduroy on groomed sections or a faint tint per ground type.
