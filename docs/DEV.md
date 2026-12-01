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
                     colour from normal.y, ground type, curvature AO, corduroy; outer
                     columns over the hills beyond the rim follow a rider who flies out
    obstacles.js     instanced pines (3 variants, groves), shrubs, boulders,
                     outcrops; soft circle colliders
    landmarks.js     rare one-off set pieces (lift, hut, chapel, arch, ...), at most
                     one per chunk; owned by obstacles.js, animated as a visual
  player/
    player.js        state machine + shared body; deflectOffProps()
    states/ride.js   slope gravity - drag - carve cost; launches when the ground
                     drops away faster than gravity
    states/air.js    ballistic, or the board dive (prone); always lands
                     (landIfDown and the glider forces glide(), shared with wingsuit)
    states/wingsuit.js  gliding: lift + drag ~ v^2, steer turns the flight path
  art/               palette, shared materials (+ Fresnel rim), sky + distant
                     ridgelines, lighting, rider, prop + landmark geometry
  camera/            spring-damped chase camera (sway, speed FOV, portrait framing)
  fx/                carve ribbon, snow puff pool (snowPuffs) + what spawns it
                     (snowEffects), wind streaks, wingtip light trails (wingTrails)
                     speed blur (speedBlur: a post pass, owned by main.js)
  input/             keyboard + touch
  ui/                HUD, start screen, settings panel, storage (best + settings)
```

**Module contract.** Every visual module is a class with `constructor(scene, ...)`,
`update(dt, playerState)`, optional `reset()`, and `dispose()`. `playerState` is the
read-only snapshot `Player` writes each frame: `{ state, position, velocity, normal,
heading, steer, fwd, speed, speedFrac, grounded, wing, airTime, stateTime, distance, events }`,
where `events` holds one-frame flags `launched, landed, landImpact, ollie, bumped,
wingOpen, wingClose, boost`.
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

## Side mountains from flight altitude (2026-12-01)

Report: "the mountains on the side still look quite bad" (smooth, muddy, soft against
the sky). Causes, found by toggling each in a frozen wingsuit pose (same seed, spot and
camera, before/after):
1. **Speed blur** (the smear at 36+ m/s): the radial blur treated the whole frame alike, so
   the nearest mountain flank at the screen edge was smeared like the snow underfoot.
2. **Fog**: `FogExp2` at 2/fogFar is already 27% at 100 m and 63% at 0.5 fogFar, so
   everything past ~150 m melted into peach (and the valley washed out). Fog off showed
   fine geometry.
3. **Smooth shading on coarse geometry**: outer columns are 11-27 m apart, so vertex
   colour and normals can't carry rock, snow or ridges; the shaded (-x) flank got only
   hemisphere light, so it read as one muddy periwinkle-brown mass; the Fresnel rim added
   a halo on its silhouette.
Not causes: vertex resolution as such (wireframe is fine), tone mapping, shadows.

Changes (visual only; heightfield, track and collisions untouched):
- `speedBlur.js`: blur only what is near, by the depth buffer (`REACH` 16-60 m); far
  mountains, ridges and sky stay sharp. Retuned for the new top speed: `SPEED` [30, 66],
  `AMOUNT` 0.095. Costs a depth texture on the target (mobile: no MSAA, so no resolve).
- Fog is now linear `THREE.Fog` from 0.3 x fogFar, and `art/mountains.js` `installAir()`
  overrides `fog_fragment`: the middle distance goes lilac, the last stretch melts into
  the horizon colour (distant ridges read as silhouettes). `AIR` in `palette.js`.
- `art/mountains.js` `addMountains()`: per-pixel shading off the valley floor (vertex
  attribute `aMtn`: weight past 50-66 width-scaled m, baked hollow AO). Two triangle
  lattices tilt the normal (11x8 m facets plus 46x30 m planes), rock/snow is picked per
  facet with hard anti-aliased edges, quiet strata, snow lodged in the rock, a warm
  bounce light for the side facing away from the sun, no rim glow. `MOUNTAIN` in
  `palette.js`. Facets fade out when smaller than a few pixels.
- `world/forest.js`: ~36 (mobile) / 80 (desktop) small snowy pines per chunk in groves
  on gentle ground more than 72 m off the centre: scale cues. One InstancedMesh, no
  colliders, no shadows (`quality.forestPerChunk`).
- `art/ridges.js`: two extra bands below the horizon (receding foothills) fill the open
  air down-valley.
Measured on an M1 (headless Chrome, 1500x810 at 1.33x, frozen poses, median frame incl.
readback): desktop 10-11.7 -> 12-12.9 ms, +1 draw call, +35k tris; `?q=low` (844x390
at 2x) 2.3-3.2 -> 3.0-3.4 ms, +1 call, +15k tris. Not measured on a phone. Terrain chunk
build is a little slower (forest placement, ~1 ms). `npm run sim` is unchanged.
The pines on the walls have no colliders: a rider landing up there passes through them.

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
  Distance and speed are off by default (a saved choice wins).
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

### Session 2f (2026-12-01): wingsuit
`Q` on a keyboard, or the round wing button on the right edge on touch screens (shown
only while riding), opens the wingsuit; press again to fold it. In the air it opens
straight away; on the snow it pops an ollie first. Touching down always lands it.
- **Physics** (`states/wingsuit.js`, `PHYS.wing*`; numbers below were retuned in part 3): point-mass glider. Lift is
  perpendicular to the velocity in its vertical plane (straight up in level flight,
  forward out of a dive, so a cliff drop swoops into a glide by itself), drag opposes
  it, both `k v^2` and ramped in over `wingOpenTime`. Lift is capped at 1.6 g. Glide
  ratio 2.4 (0.42 glide slope), steady speed ~31 m/s. Steering turns the flight path at
  0.9 rad/s. Folding goes back to `air` with `{ resume: true }` (same airTime, no second
  launch event). New one-frame events `wingOpen` / `wingClose`; snapshot `wing` (0..1).
- **Tuning note:** at glide ratio 2.8 the probe found 3-4 km flights 100 m above the
  snow (the glide beat the map's average slope over steep + cliff stretches). At 2.4
  (4 seeds x 240 s, a deploy every ~6 s on the track autopilot): 130 flights, median
  2.1 s, p90 5 s, max 47 s; landing impact max 11.5 m/s.
- **Look** (`art/rider.js`): orange membranes (wrist to knee under each arm, plus a
  tail wing between the legs) in a second SkinnedMesh on the same skeleton (+1 draw call
  and +1 shadow, only while visible; `mats.wing` is double-sided). Each membrane vertex
  blends the weights of the two limb edges it hangs between, so spreading the arms opens
  the wing. Flying pose: prone (`Q_FLY`), pivoting about the hips, arms straight out,
  legs straight, head tipped back, bank into turns, a little pitch with the glide path.
  The board got its own bone (`B.board`) and swings flat under the boots, deck up: with
  the board fixed to the soles its dark base faced the chase camera and hid the rider.
- **Camera:** eases 0.6 m further back and 1.5 m higher while the wings are out.
- Verified in the browser (stepped manually: the hidden pane throttles rAF): Q from the
  snow and in the air, fold + reopen mid-flight, landing hides the wings, banked turn,
  and in an emulated 700x390 touch screen the button sits at the right edge, a tap opens
  the wings (button turns solid orange, aria-pressed) without leaking a tap-ollie.
  `npm run sim` unchanged (riders never press Q). Not checked on a real phone.

### Session 2f, part 2: W / S axis and a higher top speed
Playtest ask: the wingsuit needs up/down, the board should have had accelerate / slow,
and the board's top speed should be higher.
- **Input** (`input.js`): a second axis `fwd` in [-1, 1]. `W` / `↑` = +1, `S` / `↓` = -1
  (ramped like steering). Touch: the same drag that steers, read vertically: drag up =
  forward. A 25% dead zone keeps carving from braking by accident.
- **Board** (`ride.js`): tuck multiplies drag by `1 - tuckDrag` (0.45); brake adds up
  to `brakeDecel` (7 m/s^2), faded in between `brakeFloor` 4-10 m/s so it never stops the
  run. `maxSpeed` 32 -> 44 m/s. Untucked speeds barely change (steep sections now settle
  ~33 m/s instead of hitting the old 32 cap). Probe, 3 seeds x 90 s on the track autopilot:
  neutral avg ~85 km/h, full tuck ~107 (top ~140), full brake ~23 km/h.
  Rider: tuck crouches lower with the arms in; brake stands up a little; braking throws
  spray off the heel edge (`snowEffects.spray`).
- **Wingsuit** (`wingsuit.js`): `fwd` changes the angle of attack. Dive: lift x 0.45,
  drag x 0.7 (glide 1.5, ~44 m/s steady). Flare: lift x 1.45, drag x 2.3 (pulls up, bleeds
  speed, ~24 m/s steady). The rider pitches nose-down / nose-up with it. From 40 m up:
  neutral reaches ~101 km/h, a dive ~119 km/h, and lands sooner.
- **Camera:** speed FOV keeps growing to 1.25 x `refTopSpeed`, so tucked speed reads.
- `npm run sim` (12 x 2.5 km, no rider uses `fwd`): slowest 50 km/h, cliff landings
  median 8-9 / max 16.8 m/s, 0 height steps: same as before.

### Session 2f, part 3: floatier wingsuit, real pull-ups
Playtest: "falls too quickly, doesn't rise enough from going down at a steep angle and
pulling up". Free-air test (`dive 5 s, then flare`): the old flare (drag x 2.3) still
lost 57 m. At dive speed it braked harder than gravity, so the speed never became height.
- Glide ratio 2.4 -> 3.15, steady speed 31 -> 26 m/s. The sink you feel is relative to
  the slope: over a cruise slope it went from ~3.6 to ~0.4 m/s.
- Flare is now mostly lift (lift x 1.8, drag x 1.15); the lift cap is 2.5 g (was 1.6).
  Dive 5 s then flare 8 s climbs ~26 m off its low point (was 0). A held flare is a slow
  float: ~20 m/s, sinking ~4 m/s.
- **Consequence: flights can last minutes.** A glide this flat beats the average map
  slope, so the terrain probe's flights often never ended. A soft ceiling
  (`wingCeiling` 25-70 m, lift x 0.4 at the top) keeps them at ~30-55 m above the snow
  instead of the 230-430 m they reached without it. Q folds the wings to come down.
  Flying (~93 km/h neutral, ~70 km/h floating) isn't faster than riding a tuck, so it
  doesn't inflate the distance score much. If endless flights feel wrong, raise
  `wingDrag` toward ~0.0047 (glide 3.0): flights then come down over cruise slopes.
- Landing impact max 8.7 m/s in the probe; `npm run sim` unchanged.

### Session 2f, part 4: landing boost and wingtip light trails
- **Landing boost** (`landIfDown` in `air.js`): touching down after wingsuit flight
  (still flying, or folded earlier in the same air: `Player.wingTime` counts it) adds
  `wingLandBoost` (14 m/s, ~50 km/h). It's scaled by flight time from 1.5 to 4 s, so a
  quick ollie + Q hop earns almost nothing, and capped at `maxSpeed`. For
  `wingBoostHold` (3 s) ride drag is cut to 40%, easing back, so the surge carries.
  Probe (seed 2, track autopilot, landing at ~85 km/h): a 3 s flight lands at 116 km/h,
  6 s at 136, still ~100 five seconds later. New one-frame event `boost` (m/s gained);
  `SnowEffects.boost` throws a rooster tail behind the board.
- **Wingtip light trails** (`fx/wingTrails.js`, one draw call): two camera-facing
  additive ribbons (white core, cyan glow) from `Rider.tipL` / `tipR` (glove tips,
  world space, written in `Rider.update` while the wings are out). Fade in between 28
  and 38 m/s (only a dive gets there; a neutral glide is ~26), live 0.32 s (~12 m at
  dive speed), and fade out within 2.5-6.5 m of the camera: the trail streams back
  toward the chase camera, and at 0.75 s it ran past it and speared the screen.
  Listed after the rider in `Game.visuals`.

### Session 2f, part 5: wider flight envelope, land beyond the valley
**Flight angles** (`PHYS`): in the air (wingsuit, and ballistic after folding) you
may turn up to `wingMaxHeading` 2.1 rad (~120 deg) off the fall line (the board keeps
`maxHeading` 1.35; landing clamps back). Turn rate 0.9 -> 1.3 rad/s, visual bank 0.55 ->
0.9 rad. Dive lift x 0.15 (was 0.3), flare lift x 2.1 (was 1.8), lift cap 2.5 -> 3.2 g.
Free air: a 5 s dive drops 92 m (was 79) and the following flare climbs 29-37 m off its
low point. The rider pitches with 70% of the flight-path angle (was 35%) plus W / S, up
to a near-vertical dive (-1.4 rad) or a steep pull-up (+1.3).

**Outer land** (`heightfield.height`): past the valley rim (`OUTER_IN` 112 m from the
valley centre, full by 190 m) rolling hills: broad swells, smaller hills and ridged
crests, all stretched down the fall line (d scales 500-900 m), so their downhill gradient
stays small and the base slope still wins. Probe: 32 starts on the hills (8 seeds, 250-600
m out, no steering, 2 min each): slowest moment 10 km/h for 0.3 s, no stall. There are
no props out there yet.

**Terrain mesh** (`terrain.js`): each chunk now has `terrainOuterCols` extra columns per
side (mobile 12, desktop 18) beyond the valley's ±110 m. Column density is
~1 / (rim spacing + 0.22 x distance from a focus), normalised to exactly M columns.
- Default: they reach `fogFar + 120` m past the rim, bunched at the rim.
- `follow(u)`: once the rider is 150 m+ past a rim, that side re-centres on them (focus
  steps of 200 m, hysteresis) and reaches `fogFar + 120` m beyond them. Near the rider:
  ~27 m spacing on mobile, 11-17 m on desktop.
- A layout change bumps `gen`; stale chunks rebuild 2 per frame, nearest first, without
  props (`build(ch, k, false)`). Rebuilding all at once was a 58 ms frame on desktop;
  now the worst is 13 ms. Adjacent chunks briefly disagree along their shared edge, so
  every chunk has skirts: its first and last rows hung 12 m lower, both windings.
- Cost (median chunk build, Node, incl. props): mobile ~1.5 ms, desktop 2.7 -> 3.7 ms;
  triangles per chunk mobile 3.5k -> 6.0k, desktop 11.3k -> 16.9k (incl. skirts).
  Not measured on a phone.

### Session 2g (2026-12-01): board dive, board separation, speed blur
**Board dive** (`AirState` with `prone`, `PHYS.prone*`): folding the wings (Q) more than
`proneMinHeight` 9 m above the snow lays the rider flat on the board instead of a plain
air. Same glider forces as the wingsuit (`glide()` in `air.js`, now shared) with
prone coefficients: lift 0.009, drag 0.0018, lift cap 0.85 g, gravity x 1.4, plus a
gamey forward push (`proneThrust` 7 m/s^2, fading out between 38 and 54 m/s horizontal):
gravity alone only adds ~4 m/s per second in a shallow dive. Free air from 50 m: ~160 km/h
after 2 s, ~200 after 5 s, sinking 15-30 m/s (the wingsuit holds height). W / S use the
wingsuit's dive / flare multipliers. `proneRise`: 0.6 s before impact (or below 2.5 m)
the rider gets up (`events.proneRise`), the rest is a plain air.
Landing: speed cap `overSpeed` 56 m/s (~200 km/h). The ride state no longer clamps to
`maxSpeed` from above: anything over it only bleeds off through drag, and landing over
`maxSpeed` gets the boost's low-drag hold. Typical: land ~190-200 km/h, ~150 after 6 s.
The snapshot gained `prone`, `above` (m over the snow) and `tImpact` (s to impact).

**Rider poses** (`rider.js`): the dive reuses the wingsuit's prone body (`Q_FLY`, hip
pivot) via `f = max(wing, prone)`; the board turns under the chest (`Q_PRONE_BOARD`,
`PRONE_BOARD`), arms grip the rails with elbows out, and the bindings' highbacks (their
own bone now) fold flat. Out of the dive: a deep squat (`SQUAT` 0.92 crouch, hips ~0.35 m
off the board), held 0.35 s after landing, standing up by 1.3 s.

**Board separation**: entering any air from the snow rolls a chance (ollie 70%, else
40%) and an amplitude (35-100% of `SEP_MAX` 0.34 m). The board drops away under the
boots (body up half, board down half, a little random pitch / roll), scaled by height
over the snow (full from 1.8 m) and back underfoot from `tImpact` 0.3 s. Bumps stay a
few cm. Off in the wingsuit, the dive and the squat.

**Wind** (`fx/speedBlur.js`, owned by `main.js`): a radial stretch blur from the
projected direction of travel, sharp in the middle and smeared toward the edges, with a
faint cold haze, fading in between 30 and 54 m/s (108-194 km/h). Below that the scene
renders straight to the screen; above it, into a half-float target (MSAA 4x on desktop)
and one full-screen pass (10 taps desktop, 6 mobile) that also does ACES + sRGB, so both
paths match at zero blur. The first frame goes through the target to compile those
shader variants up front. `renderer.info.autoReset` is off (two renders per frame).
Also: camera buffeting (`CAMERA.buffet*`, from 34 m/s), the wings and hoses flutter
faster with speed, and wind streaks moved off the middle (blur owns it) at 0.4 alpha.

**Camera**: the follow spring's lag grew with speed (~11 m at 150 km/h). Past
`CAMERA.lagSpeed` 27 m/s the excess velocity is fed forward, so the lag stops growing;
the dive eases that to `diveLagSpeed` 10 m/s, which pulls the camera in close.
`npm run sim` unchanged.

**Playtest follow-up**: the dive's push was "a bit too extreme": `proneThrust` 7 -> 3
m/s^2 (free air from 50 m: ~140 km/h after 2 s, was ~160). The wingsuit dive "should go
even steeper": `diveLift` 0.85 -> 1.35, so full W gives negative lift and pushes the
path down (faded out between ~70 and ~84 deg in `glide()`, so it never tips onto its
back), `diveDrag` 0.3 -> 0.4. Full W from a glide: ~60 deg after 2 s, ~85 deg (nearly
straight down) after 4 s; a 5 s dive drops 132 m (was 92). The rider pitches up to -89
deg (`wingPitch` 1.0, path-angle clamp -1.3 rad). Trade-off: pulling out of a full
vertical dive climbs ~18 m (from a shallower one, more). Landing a steep dive projected
almost all of the speed away (160 km/h in, 16 out), so landings with wingsuit time keep
at least `diveCarry` 0.6 of the whole speed (browser: 129 km/h in, 128 out with boost).

### Session 2h (2026-12-01): landmarks

Ten rare set pieces (`world/landmarks.js` places them, `art/landmarks.js` builds them):
a chairlift with moving chairs, a wooden ski hut (sometimes with a snowman), an alpine
chapel, an igloo, snowmen (one or two), a parked groomer, a stone cairn with prayer
flags, a wooden lookout tower, a rock arch spanning the track and a hot-air balloon.
- **Rarity:** each chunk rolls `landmarkChance` 0.22 from its own seeded RNG (separate
  from the props' stream, so trees and rocks keep their layout), then picks a type by
  `landmarkWeights`. None before `landmarkMinD` (220 m). Over 205 km of chunks: one
  every ~430 m; hut every 2.8 km, lift 3.2, balloon 3.7, snowman 3.9, cairn and igloo
  4.5, tower and groomer 5.1, arch 6.6, chapel 6.8. A roll whose piece finds no valid
  spot leaves the chunk empty.
- **Placement:** every piece checks its whole spot before writing anything: off the
  track by its radius over its length (the track bends), not `isKeepClear` (kickers,
  ledge lines, cliff landings), `normal.y >= 0.82`, not near a rock face, and a footprint
  drop limit. Buildings sit on their highest corner with a stone plinth reaching down.
  The igloo turns its entrance to the low side (an uphill tunnel gets buried). The
  groomer pitches and rolls to the ground under its tracks. The lift runs down the fall
  line 24-46 m off the track with both cables at least 3.8 m over the snow; the arch
  stands square across the track with ~9 m+ clear above it and no kicker within 14 m.
- **Rendering:** like the props: one InstancedMesh per kit (17, glow parts separate,
  drawn with the new self-lit `materials.glow`), a fixed block per chunk slot,
  zero-scaled when unused and hidden while no slot uses the kit (no draw call). Lift
  chairs run round the cable loop at 2.2 m/s and balloons bob, in `Landmarks.update`.
- **Collision:** circles per piece join the chunk's prop colliders (lift towers and
  terminals, building halves, arch legs). Other props keep out of each piece's
  footprint (`blocks()`). The balloon has none, and so has the arch's span: a wingsuit
  flight can clip through the rock.
- `?lm=<type>` (e.g. `?lm=lift`) forces that type into every chunk where it fits.
- Sim: all three riders 90 / 89 / 92 km/h, never under 11 km/h, 0 height steps
  (after the dead-stop fix below).

### Session 2h fix: no dead stops in dips

With the landmarks in, the `none` rider's line changed and it dead-stopped at seed 5,
d 1471 m: a closed dip on a gorge wall that steering, the ollie and the wingsuit all
failed to leave. Two causes, two fixes:
- **Terrain (gorge entries):** as a valley narrows, the wall (a function of `u / W`)
  moves inward, so at a fixed spot it rises ~12 m over 50 m: a dam ahead. The wall's
  gullies would lead out, but the fluted spines were laid out in plain metres (`uv / 19`),
  so they cut across the narrowing wall and a crest could close the gully off. Spines are
  now laid out in width-scaled units (`uv / (W * SPINE_U)`, `SPINE_U` 26) and move in
  with the wall. Narrow valleys pack them closer, so the crest rounding grows with
  `W^-1.25` (top normalised): the sharpest wall crease stays at ~0.028 (cliff-face level),
  0 height steps. Closed dips (no lower point on a 3 m ring) in 6 seeds x 3 km: 71 -> 22,
  gorges 60 -> ~1; the rest are 5-25 cm.
- **Physics (any dip at zero speed):** speed is a scalar >= 0 and the heading is clamped
  within `maxHeading` of downhill, so in a dip whose far rim rises ahead, speed sat at 0
  and the nose could not turn round. Even a 5 cm wind-ripple dip on a flat (some on the
  track) held a rider who came in at 2 m/s. Now below `creepSpeed` (2.5 m/s) the rider
  skates on (`creepAccel` 4 m/s^2 against the slope); the heading clamp keeps that
  pointing downhill, so it always leads out. Normal riding never gets this slow.
- Check: a rider dropped at 2 m/s into every closed dip of 12 seeds x 3 km, three
  headings each: 102 dips, 0 stuck (before: 15 of 27 at 6 seeds).

### Session 2h, playtest follow-up
- **Slope gravity gain** `slopeGain` 1.2 in `ride.js`: downhill pulls harder, climbs
  (banks, rollers, run-outs) bleed speed faster. Sim: average 90 -> 98 km/h, slowest
  48 -> 58 km/h, airs 90 -> 122 (track rider), max landing impact 14.8 -> 16-18 m/s.
- **Quicker steering:** keys reach full steer in ~0.12 s (ramp 5 -> 8 /s), turn rates
  2.1 / 1.1 -> 2.4 / 1.3 rad/s (low / top speed), carve lean 0.5 -> 0.6 rad and quicker.
  Sim: the track rider is off the track 1% of the distance (was 2%), bumps 132 -> 117.
- **Kicker lip trim removed** (`art/kickerTrim.js` and `hf.kickerLip`): the cyan edge
  line read as detached from the ramp. Kickers are just the coral ramp now.

### Session 2i (2026-12-01): nitro
- **Charge** (`Player.chargeNitro`, `PHYS.nitro*`): every landing adds
  0.35 x smoothstep(2 m, 5 m) of the air's peak height above the snow (tracked in
  `landIfDown`). A flat ollie (~1.7 m) earns nothing; wingsuit flights don't count.
  Sim (track rider): ~1 full charge per 1.9 km.
- **Fire** (E / the blue nitro button above the wing button, shown only while full):
  5 s of +16 m/s^2 along the travel direction in every state, fading out toward
  56 m/s; ride's speed cap lifts to 56 for the burn, then the low-drag hold lets it
  bleed off. Sim: burns average ~190 km/h.
- **Charge bar** (`#nitro-bar`, `Hud`): a 2 px white hairline at the top centre, shown
  only when a jump adds charge; fills over 0.25 s, gone 0.5 s later.
- **Jet flames** (`fx/nitroJets.js`, one Points draw call): blue pixel squares out of
  the two pack nozzles (`Rider.jetL/R/jetDir`). Size and screen position snap to a
  3 px grid and colour steps through 4 blues. Opaque, not additive: additive blue
  washed out to white over the snow.

### Session 2i, playtest follow-up
- **Sky washing out in the board dive** (and any time past ~108 km/h): the speed blur
  renders into a target, where three.js skips tone mapping. First fixed by pre-inverting
  the sky and fog colours, which left part-fogged terrain changing colour at each switch
  (replaced 2026-12-01: the target is now flagged `isXRRenderTarget` with an sRGB
  colour space, so three draws it exactly like the screen and the blur pass only copies).
- **Far chunks built late** (2026-12-01): `Terrain.update`'s alternating search stopped
  after `count` steps, so chunks appeared 192 m (mobile) / 256 m (desktop) ahead.
- **Adaptive resolution** now resizes before drawing (a resize clears the canvas).
- **Three kicker sizes** (`WORLD.kickerSizes`): small 7-9 m / lip 0.10-0.14, medium
  11-14 m / 0.17-0.22, large 16-20 m / 0.24-0.30, wider as they grow; the backside drop
  scales with height. Peak air above the snow, no ollie: ~2.5 / 4 / 7.4 m (an ollie at
  the lip adds ~3 m). More of them: kickerCell 220 -> 160, chance 0.95, allowed where
  the track is up to 0.42 off the fall line: ~1 per 430 m (was ~1 per 680 m).
- **Why nitro never charged:** the old kickers rarely threw anyone 2 m above the snow,
  so only cliffs counted. Now: + 0.4 x smoothstep(2, 4.5 m): about three medium / large
  jumps fill it (sim: 1 per 1.7 km without ollies, 1 per 1.1 km with). The bar got a faint
  dark outline: plain white vanished against the pale sky.

### Session 2i, second playtest (built by three Sonnet subagents, reviewed)
- **Nitro flames toned down** (~40% less visual mass: fewer, smaller, shorter, softer
  core; pixel snapping and stepped ramp kept).
- **Charge burst** (`fx/chargeBurst.js`, one Points call): a ring of pixel squares on the
  snow plus rising sparkles on every charging landing, bigger when it fills.
- **Buttons restyled** to the UI family: 52 px frosted-glass discs; wing glyph soft
  terracotta (filled coral when open); nitro a cyan-ringed glass disc with a pop-in and
  a slow breathing ring. Charge bar 3 px, holds 1 s, flashes on each gain, turns cyan and
  swells once when full.
- **Sound** (`audio/audio.js`, Web Audio, all synthesized, no assets): wind by speed
  (brighter in the air, flutter in the wingsuit), carve hiss on the snow, nitro roar;
  one-shots for ollie, landing (by impact), prop bump, wings open / close, nitro ignition,
  a chime per charge and an arpeggio when full. "Sound" toggle in Settings (on by
  default); muted while the page is hidden. Starts on the first key / tap.
- **Flight sound fix** (playtest: "sounds like a helicopter"): the wingsuit wind had a
  steady 7 Hz amplitude LFO (a rotor beat) and the noise looped every 2 s with a seam.
  Now: no LFO; slow irregular gusts (sines at 1.43 and 3.71 rad/s, +-14%) on level and
  brightness, slower smoothing (0.25-0.3 s), a soft high "rush" band while airborne, and
  8 s noise loops with DC removed and a 0.3 s equal-power crossfade at the seam.

### Session 2j (2026-12-01): a higher top end
Playtest ask: raise the reachable top speed and the way speed scales toward the upper
end; the game should feel faster once you carry speed in the wingsuit, above all when
diving. Low-speed handling is unchanged (a neutral glide is still 25.8 m/s, cruise on
the board the same); everything new starts above ~30 m/s.
- **Physics** (`PHYS`): `glideDragEase` 0.25 / `rideDragEase` 0.12: drag grows less
  steeply between `easeSpeed` 30 and 55 m/s (wingsuit, board dive and snow), so speed
  keeps building and carried speed lasts. `diveRush` 4.5 m/s^2: a push along the path
  while diving (x steepness, fades in 28-38 m/s, out 52-68), because the soft ceiling
  leaves only a few seconds of height. `wingMaxLift` 3.2 -> 3.8 g so pull-outs from the
  faster dives lose no more height than before. Caps: `maxSpeed` 44 -> 49, `overSpeed`
  and `nitroMaxSpeed` 56 -> 66 m/s, `proneThrustFade` [38, 54] -> [42, 62].
- **Hidden limits found:** `speedFrac` (speed / 28) saturates at ~36 m/s, and the
  camera FOV, camera distance, wind streaks, wind sound and rider flutter all hang off it
  or off ranges ending at 34-56 m/s, so nothing got faster-feeling above that. New
  snapshot value `rush` (0..1 across `PHYS.rushSpeed` 32-66 m/s) drives: FOV up to
  +6 deg more (scaled down on wide phones), camera 0.8 m closer, buffeting to 60 m/s,
  streaks 50% longer / brighter, wind louder and brighter (`audio.js` `top*`).
  Wind streaks now follow the flight path's pitch (they were horizontal, so in a dive
  they fell out of view) and respawn when they drift off the line. Wing trails are capped
  at 17 m so they don't run past the camera.
- **Numbers** (before -> after; probe script, 60 Hz): full dive from a glide, free air,
  after 3 / 5 / 8 s: 39.6 / 48.5 / 55.7 -> 44.8 / 60.2 / 66.7 m/s; terminal 60.7 -> 70.1.
  Dive to the snow over the cruise slope from 30 / 50 / 70 m: 35.7 / 39.3 / 42.1 ->
  39.9 / 43.5 / 48.2 m/s (129 / 141 / 152 -> 144 / 157 / 174 km/h). Neutral flight after a
  3 s dive stays above 35 m/s for 3.4 -> 3.6 s (5 s dive: 3.6 -> 4.1 s). Board tuck on
  slope 0.30 / 0.50: 40.6 / 44.0 -> 41.7 / 49.0; board dive from 50 m 55.4 -> 57.2;
  nitro on the board 57 -> 67 m/s. Real map, dip-pilot (8 seeds x 150 s): wingsuit p99
  42.0 -> 46.4, max 60.8 -> 61.4 m/s. Dive / flare pumping over 3 min stays bounded
  (highest 66 -> 72 m above the snow).
- Collisions: the 120 Hz step at 70 m/s is 0.58 m, under the smallest prop touch
  diameter (1.15 m), so props can't be skipped. `npm run sim` (12 x 6 km; riders never
  press W or Q): unchanged speeds (avg 105 km/h), 0 stalls, 0 height steps; cliff landing
  max 23.6 -> 27.7 m/s, bumps up ~10-25% (faster steep sections).
- Left to `fx/speedBlur.js` (owned by the map-look work): its `SPEED` [30, 54] and
  `AMOUNT` 0.075 saturate below the new top; suggested `SPEED` [30, 66], `AMOUNT` 0.095.
- Not verified: by ear (sound), on a real phone, or terrain streaming at 66 m/s beyond
  a few seconds of browser flight (chunk builds 8-15 ms at most, one per frame).

### Music
- **Soundtrack** (`audio/music/cloudcarver.m4a`, a Suno instrumental, 3:38, AAC 128 kbps,
  ~3.5 MB, encoded from the 48 kHz WAV with ffmpeg). Streamed from an `<audio>` element
  through `createMediaElementSource` into its own gain (0.3) straight to the destination,
  so it bypasses the effects master: separate "Music" toggle in Settings (on by default).
  Fades in on the first key / tap, pauses (after a short fade) while the page is hidden
  and resumes where it left off. Loops with `loop = true`: the song fades in and out by
  itself (about -36 dB at both ends), so the small AAC loop gap is inaudible. Precached by
  the service worker like everything else (raised Workbox's 2 MB per-file cap to 6 MB).
- **Service worker** (`src/sw.js`, vite-plugin-pwa `injectManifest`): hand-written so the
  precached song answers `Range` requests with a 206 (`RangeRequestsPlugin`). Safari / iOS
  won't play media from a worker that returns a plain 200, which the generated worker did.

### Not verified
- **Sound by ear:** levels and timbres are first guesses; checked only that the context
  runs and nothing throws.
- **The new kicker sizes by eye** (large ones are 2.4-3 m tall): checked in the sim
  only, the browser pane was hidden.
- **Nitro flames by eye at full frame rate:** checked only in a hidden, ~12 fps
  browser pane (flames render blue and trail; HUD bar / button checked via JS).
- **Landmarks on phones:** up to ~1.3k triangles each, most kits hidden most of the
  time; not measured on a device.
- **Speed blur on phones**: one extra full-screen pass at >108 km/h. If it costs
  frames, drop TAPS on the mobile tier or render the blur at half resolution.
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
5. **Wingsuit follow-ups** (the wingsuit itself is in, session 2f): wingtip vapour
   trails and a wind-rush sound, a `parachute` state from `wingsuit`, and maybe a
   taller cliff face as a wingsuit launch (`hf.nextCliff(d)` gives the lip).
6. **Map polish:** (2c did track corduroy, per-ground tint, AO, props, ridgelines.)
   Still open: a lip highlight on ledge edges and step tops (a "drop ahead" cue);
   rock-band terraces on gorge walls still show some vertex-colour sawtooth, and the
   far walls (5-7 m vertex spacing) smear snow/rock edges into wide bands.
   Lit snow renders mid-grey (~#BBB) on screen: the spec's light intensities (hemi 0.9,
   sun 1.4) look like pre-r155 values, and three's physically based units divide
   diffuse by pi. Worth a lighting pass (exposure or intensities) with the art owner.
   Pine shadows are drawn for every instance; a near-only caster pool would cut the
   shadow pass if a phone needs it.
