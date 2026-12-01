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
    heightfield.js   the slope as a pure function h(x, z) of a seed (gully, rolls,
                     kickers, rollers). Physics, meshes, props and camera all sample it.
    terrain.js       ring buffer of chunk meshes; colour from normal.y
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
  ui/                HUD, start screen, settings panel, storage (best + settings)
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

## Art spec: implementation notes and deviations

Implemented: palette and finishes (§2), shared materials with a Fresnel rim on the
terrain (§2), 3-stop sky dome and `FogExp2` in the horizon colour (§3), the lighting
rig with the spec's colours and intensities and a texel-snapped follow shadow (§3),
terrain colour from `normal.y` with terracotta / slate-violet rock below 0.65 (§4),
pines with rounded snow-cap "frosting", flat-shaded boulders (§4), coral kicker
ramps with emissive cyan lip strips (§4), a toy-like astro-snowboarder rider with a
glossy visor and board base (§4), carve ribbon from the active edge, instanced icosahedron snow
puffs that scale to 0, spring camera with carve sway and +8° speed FOV (§5).

Deviations, on purpose:
- **Shadow filtering:** `PCFSoftShadowMap` was removed in three r180+ (it warns and
  falls back). We use `PCFShadowMap` (soft-filtered now) with `shadow.radius`.
- **Mobile tier** (per the performance requirement): antialiasing off, DPR ≤ 1.5,
  1024 shadow map in a ±16 m frustum, terrain doesn't cast shadows, fewer props and
  particles. Desktop follows the spec (AA, 2048 shadows).
- **Sun direction** isn't specified beyond "low across the slope": ~34° from the right.
- **Not in the spec palette:** trunk brown, board-base slate, visor navy and the rider
  colours (`rider*`: cool suit white, orange accent and board, dark slate) in
  `palette.js`, marked.
- **Rider look:** the spec asks for a puffy jacket and goggles; the rider is an
  astronaut/snowboarder mix instead (white suit, orange trim, dome helmet with visor,
  life-support pack with hoses, orange board). Wind streaks were in the original brief, so they stay, toned down.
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

### Session 1e (2026-12-01): astro-snowboarder rider
`src/art/rider.js` rebuilt: white suit with orange panels, cuffs, belt and knee pads, a
dome helmet with an orange crest stripe, side lamps and a trimmed glossy visor, a
life-support pack with an orange lid and two hoses, moon boots on dark highbacks,
an orange twin-tip with a white stripe (same capsule, so the length and contact point
are unchanged).
- **One SkinnedMesh, rigid skin.** Every primitive is baked into rider space, painted
  with a vertex colour and bound 100% to one of 13 bones (board/boots, shin + thigh
  per leg, pelvis, spine, head, upper arm + forearm per side, hoses). Three geometry
  groups map to three shared materials: `mats.rider` (matte, `vertexColors`), `visor`
  and `boardBase`, which are the only glossy ones. So the rider draws in **3 calls (+3
  shadow)** instead of 13 (+13). The old `jacket`, `pants`, `helmet` and `board`
  materials are gone.
- **Smooth joints (second pass).** Legs, arms and torso are each ONE tapered lathe
  (`limb()`: radius keyframes + hemispherical caps) with *blended* skin weights:
  shin->thigh across the knee, thigh->pelvis at the hip, pelvis->spine through the
  waist, forearm->upper arm at the elbow, and the top of the shoulder ball stays 60%
  on the spine so a raised arm stretches a soft deltoid out of the torso. Everything
  else is still rigid (weight 1 on one bone). Gloves have a thumb.
- **Budget:** ~11k triangles (matte 10.5k, visor 330, base 260) but only ~5.9k
  vertices: each material part is welded with `mergeVertices` after merging, so
  shared vertices are skinned once. Raise/lower the segment counts in `limb()`,
  `ring()`, `capsule()` and the helmet sphere to trade smoothness for triangles.
- **Animation:** the existing hooks are unchanged (carve lean on the root, air tuck,
  landing compression scaled by impact, align to the ground normal). New: the crouch drops the
  hips and a 2-bone IK bends the knees, so the boots stay on the board (the old
  version scaled the whole body down into the deck). The spine bends forward with
  the crouch and twists slightly with steering, the head counters the bend and looks
  down the fall line, the arms swing against the lean and spread in the air, the
  leading arm rides higher, and the hoses sway gently and lag lean changes.
- `RoundedBoxGeometry` (1 segment) is non-indexed in r187, so all pieces are flattened
  to non-indexed before merging. `frustumCulled = false`: skinned bounds go stale and
  the rider is always on screen.
- Checked in the browser: title, chase camera, heelside and toeside carves, ollie, and
  close orbit views, and a forced 0.7 landing crouch. Scene total 23-27 draw calls on desktop. `npm run build` passes.

### Session 2 (2026-12-01): settings
- Gear button on the title screen (only between rides, never mid-run) opens a
  Settings panel with "Show distance" and "Show speed" switches. Stored in
  localStorage under `cloudcarver.settings`; missing keys fall back to defaults.
- While the panel is open the game ignores Space / taps, and focus sits on "Done", so
  Space closes the panel rather than flipping a switch or starting the ride.
- Hidden HUD items use `visibility: hidden`, so the other item keeps its corner.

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
   and `parachute` (from `wingsuit`), landing back into `ride`. Needs cliff drops in
   `heightfield.features`.
