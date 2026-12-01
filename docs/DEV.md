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
    terrain.js       ring buffer of chunk meshes bent along the centreline; vertex
                     colour from normal.y, ground type, curvature AO, corduroy
    obstacles.js     instanced pines (3 variants, groves), shrubs, boulders,
                     outcrops; soft circle colliders
  player/
    player.js        state machine + shared body; deflectOffProps()
    states/ride.js   slope gravity - drag - carve cost; launches when the ground
                     drops away faster than gravity
    states/air.js    ballistic; always lands
  art/               palette, shared materials (+ Fresnel rim), sky + distant
                     ridgelines, lighting, rider, prop geometry, kicker lip trim
  camera/            spring-damped chase camera (sway, speed FOV, portrait framing)
  fx/                carve ribbon, snow puff pool (snowPuffs) + what spawns it
                     (snowEffects), wind streaks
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

## Map graphics (terrain colour, props, horizon)

All of it is vertex colour, geometry and two small shader tweaks: no textures, no
post-processing. Physics and the heightfield shape are untouched; the only heightfield
addition is a read-only accessor, `groundWeights(d, out)`.

**Terrain colour** (`terrain.js`, per vertex at chunk build, no allocation):
- Base: cream snow, periwinkle on steeper ground (§4 `normal.y`), slightly less in powder
  (pillowy) and less on convex crests (they stay crisp white).
- Track ribbon (from 2b, kept): `hf.trackWeight` -> `tgrid`; off-track snow is shaded
  at least 0.5 toward periwinkle, so the track reads through the bends. All the other
  terms add on top of that floor; keep the contrast if you rework colours.
- Baked AO: curvature (Laplacian of the height grid, across at the row's own u and down
  the rows) darkens hollows toward periwinkle: mogul troughs, ripple troughs, wall
  creases, kicker transitions. Strength per ground (`aoK`): moguls most, powder least.
- Groomed corduroy on the track: a sine of the offset from the track centre
  (`x - hf.centerX(d)`), so the bands follow the zig-zag. Period = 4 column spacings
  (desktop 3.5 m, mobile 7 m, ~one groomer pass) so it can't alias on the mesh. A faint
  periwinkle tint plus a small sideways normal tilt (shading only), so they catch the
  low sun. Fades out off the track, on kickers and with the ground blend.
- Snow -> rock: a "scree" band (periwinkle pulled to slate) before the rock, a ragged
  threshold (15 m value noise on `normal.y`), then terracotta / slate patches with soft
  height strata (2.6 m) that fade out where one vertex step spans too much height to
  resolve them (far walls are 5-7 m apart; unfaded strata alias into diagonal streaks).
- Ground weights come from `hf.groundWeights(d)`, which follows the shape's section blend.

**Fresnel rim** (`materials.js`): `pow(1 - N.V, 2.5)`, warm peach on sun-facing ground and
cool lilac on the shadow side (from `directionalLights[0]`), faded out on dark albedo so
rock stays matte. Program cache key `rim2`.

**Props** (`art/props.js`, `world/obstacles.js`): one InstancedMesh per shape, fixed
instance block per chunk slot, zero-scaled when unused. Every visible prop has a collider.
- Pines, 3 variants (classic 3 tiers, tall 4 tiers, young 2 tiers), each a custom lathe:
  bevelled lip, frosting that overhangs the foliage and droops in drips (per-column
  random), then a domed cap. Mobile: 7 sides, no underside ring (~150-280 tris); desktop:
  8 sides with the underside (~220-430).
- Placement keeps 2b's three kinds at the same rates: pines on the track, rows lining
  the track edges (the bend cue), and the rest over the valley. That last share now
  grows in groves: 2-4 per chunk, kept 14 m+ off the track, tall pines in the middle,
  young ones on the fringe, size falling off from the centre.
- Shrubs: sage cushions with snow tops and bare twigs, on grove fringes and just
  outside the track edges, never on the track. No shadows.
- Boulders: displaced icosahedron (80 faces), flat-shaded, snow on up-facing faces,
  per-face tone jitter, buried 42%. Placement as in 2b; boulders off the track seed
  clusters (one satellite generation, never onto the track). Bigger on rocky ground.
- Outcrops: a 3-piece terracotta crag (leaning block + two shoulders, 120 faces) on
  rock-coloured bands and spines on the valley walls beyond the floor (never ledge
  faces; `0.4 < normal.y < 0.76`), oriented with its leaning
  face downhill, and up to 3 on a cliff face. Face crags must sit 1.5 m + slope below
  the ground 4 m uphill, so nothing reaches into a flight path off the lip.
- The rock material is now vertex-coloured (`materials.rock`, flat-shaded).

**Distant ridgelines** (`art/ridges.js`): two rings of mountain silhouettes (far lilac,
near periwinkle) parented to the sky dome, pinned to the far plane, unfogged and not
tone mapped. Haze is by elevation (pure fog colour below ~-2°), so they rise out of the
fogged end of the valley. Profiles are integer-frequency sine octaves (closed loop),
calm on purpose (spec: no high-frequency noise). 1 draw call, 1k triangles.

## Art spec: implementation notes and deviations

Implemented: palette and finishes (§2), shared materials with a Fresnel rim on the
terrain (§2), 3-stop sky dome and `FogExp2` in the horizon colour (§3), the lighting
rig with the spec's colours and intensities and a texel-snapped follow shadow (§3),
terrain colour from `normal.y` with terracotta / slate-violet rock below 0.65 (§4),
pines with thick drippy snow-cap "frosting", flat-shaded snow-capped boulders and
terracotta outcrops (§4), distant pastel ridgelines in the fog (§3), coral kicker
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

### Session 2b fix: no pockets, no stalls against walls
Reported by the map-graphics session: a prop at the foot of a rock face makes a pocket.
The wall deflection turns the rider into the prop, the prop pushes back, and contact
flickers between steps, so the wedge timer kept resetting and never fired (seed 8,
d 1946 pinned the track autopilot for 15 min with their prop layout). Fixes:
- `Player.noteContact()`: prop touches *and* rock-face glances count toward the wedge
  timer, and it only resets after `PHYS.contactGap` (0.15 s) without contact. A wedge
  (> 0.2 s) ghosts props for 0.35 s, and the rider slides along the face and out.
- Holding into a wall can't stall you any more: when climbing below ~9 m/s, steering
  fades (`PHYS.stallSpeed`) and the fall-line pull triples, so the nose swings downhill.
Verified on a copy of the map-graphics branch with its prop guard removed: the old
physics reproduced the pin, the new one rides through at 50 km/h (all riders ≥ 50 km/h).

### Session 2c (2026-12-01): map graphics uplift
Terrain colour by ground type (corduroy, powder softness, mogul AO, rocky scree and
strata), curvature AO, two-tone Fresnel rim, three pine variants in groves with thick
frosting, shrubs, snow-capped boulder clusters, terracotta outcrops on rock bands and
cliff faces, distant ridgelines. Details in "Map graphics" above.

Rebased onto 2b (zig-zag track): colours keep 2b's track ribbon as a floor, corduroy
follows the track, placement keeps 2b's track / lining / valley rates (groves take the
valley share; young pines lining the track are grown to classic height so the rows
still read as the bend cue).

Perf, seed 7 at d 1750, same measuring script on 2b and 2c (`renderer.info` after one
render incl. the shadow pass; chunk = median of 24 rebuilds incl. props, M-series Mac):

| tier | draw calls | triangles | chunk build |
|------|-----------:|----------:|------------:|
| `?q=low` (844x390) 2b | 40 | 95k | 0.6 ms |
| `?q=low` 2c | 48 | 131k | 0.9 ms |
| `?q=high` (1280x720) 2b | 45 | 255k | 2.2 ms |
| `?q=high` 2c | 53 | 381k | 2.3 ms |

+8 calls = 3 pine variants + boulders + outcrops (each also in the shadow pass) +
shrubs (no shadow) + ridges. Triangle counts include zero-scaled instances and the
shadow pass (every caster instance is drawn into the shadow map, inside its frustum or not).
The +0.3 ms chunk build on low is mostly `_nearWall` (4 normals per prop, below).

**Prop/wall pockets.** The first rebase run pinned the track autopilot for 15 minutes
(seed 8, d 1946): ride.js glances the rider along a wall-steep face, into a pine at the
face's foot, which pushes them back; contact with each flickers frame to frame, so
`touchTime` keeps resetting and the wedge ghosting never fires. Props now keep off
ground steeper than `PHYS.wallSlope` within ~2.5 m (`Obstacles._nearWall`). The physics
hole is fixed too ("Session 2b fix" above: wall glances count toward the wedge timer);
the guard stays because a pine growing out of a rock face's foot looks wrong anyway.

`npm run sim` (12 x 2.5 km), 2b -> 2c: track rider slowest 54 -> 53 km/h, bumps
135 -> 139; lazy 44 -> 50, none 51 -> 38 km/h (flat/powder; run-to-run layout noise);
0 s under 11 km/h for every rider, 0 height steps. 12 x 6 km: no stalls either.

### Session 2d (2026-12-01): effects pass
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

### Session 2e (2026-12-01): stronger jumps
Jumps felt weak: at ~95 km/h a kicker gave ~1.0 s of air and a 1.8 m apex, an ollie
0.75 s and 0.7 m. Now (`PHYS` in `config.js`):
- `ollieImpulse` 3.8 -> 5.6 m/s.
- `kickerPop` 3.6 m/s: the rider pops the lip automatically (scaled by how far up the
  ramp, `kickerWeight`). An ollie off the lip keeps half of it (`ollieKickerPop`).
- Hang time: on popped airs only, gravity eases to `hangGravity` (55%) near the top of
  the arc, measured against the slope underneath. It ends once falling faster than
  `hangBand` relative to the slope or after `hangMax` (1.3 s), so cliff drops keep their
  plain ballistic path (their landings are shaped to it).

Probe (12 seeds x 2.5 km, track autopilot), before -> after:

| air | air time (median) | apex (median) | impact (median / max) |
|-----|------------------:|--------------:|----------------------:|
| kicker | 0.98 -> 1.84 s | 1.8 -> 3.9 m | 5.8 / 10.3 -> 8.2 / 13.7 m/s |
| kicker + ollie | 1.72 -> 2.54 s | 4.3 -> 7.7 m | 9.2 / 12.2 -> 11.8 / 16.4 m/s |
| ollie | 0.75 -> 1.29 s | 0.7 -> 1.7 m | 3.7 / 16.8 -> 5.5 / 21.1 m/s |

The ollie maximum is an ollie right at a cliff lip. Landings always stick; the rider's
crouch and the landing FX clamp their response (0.7 and 16.5 m/s). `npm run sim`:
no stalls (slowest 50 km/h), cliff landings unchanged (median ~9 m/s).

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
6. **Map polish:** (2c did track corduroy, per-ground tint, AO, props, ridgelines.)
   Still open: a lip highlight on ledge edges and step tops (a "drop ahead" cue);
   rock-band terraces on gorge walls still show some vertex-colour sawtooth, and the
   far walls (5-7 m vertex spacing) smear snow/rock edges into wide bands.
   Lit snow renders mid-grey (~#BBB) on screen: the spec's light intensities (hemi 0.9,
   sun 1.4) look like pre-r155 values, and three's physically based units divide
   diffuse by pi. Worth a lighting pass (exposure or intensities) with the art owner.
   Pine shadows are drawn for every instance; a near-only caster pool would cut the
   shadow pass if a phone needs it.
