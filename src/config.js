// Gameplay tunables. Physics runs at a fixed step (see Player.update).

export const PHYS = {
  g: 9.81,
  dt: 1 / 120, // fixed physics step
  maxSubsteps: 10,

  // Speed: slope gravity minus drag. With slope 0.30 these settle near 28 m/s (~100 km/h).
  dragLin: 0.018,
  dragQuad: 0.0031,
  turnDrag: 0.05, // extra decel per unit of |steer| per m/s
  refTopSpeed: 28,
  maxSpeed: 49, // ~176 km/h: only a tuck on a steep pitch gets near it
  // Past easeSpeed[0] drag grows less steeply, up to this share less at easeSpeed[1]:
  // cruising is unchanged, but speed keeps building toward the top end and carried speed
  // lasts. rideDragEase on the snow, glideDragEase in the wingsuit and board dive.
  rideDragEase: 0.12,
  glideDragEase: 0.25,
  easeSpeed: [30, 55], // m/s
  // Speed range of the "rush" effects (extra FOV, closer camera, longer wind streaks,
  // brighter wind, buffeting): snapshot.rush goes 0..1 across it. speedFrac saturates
  // at ~36 m/s, so without this nothing changes above that.
  rushSpeed: [32, 66], // m/s
  // Long runs: the board gets faster, gently. Over rampStart..rampEnd seconds of riding (smoothstep)
  // the top speed grows by rampSpeedGain and ground drag eases by rampDragEase (the clamp alone
  // would not do it: cruise speed is set by drag). ~+16% cruise / +18% cap by 4.5 min.
  rampStart: 100,
  rampEnd: 280,
  rampSpeedGain: 0.18,
  rampDragEase: 0.25,
  // W / S on the board. Tuck: drag x (1 - tuckDrag) at full tuck (cruise slope settles
  // near 38 m/s instead of 28). Brake: extra deceleration, fading out at low speed so
  // braking can slow you right down but never stops the run.
  tuckDrag: 0.45,
  brakeDecel: 7, // m/s^2 at full brake
  brakeFloor: [4, 10], // m/s: brake fades in between these speeds
  startSpeed: 7,
  // Slope gravity gain while riding: > 1 makes downhill pull harder and climbs (banks,
  // rollers, run-outs) bleed speed faster than plain g * sin(slope). Playtest: 1 felt flat.
  slopeGain: 1.2,

  // Steering
  turnRateLow: 2.4, // rad/s at low speed (playtest: 2.1 turned in too late)
  turnRateHigh: 1.3, // rad/s at top speed (was 1.1)
  fallLinePull: 2.6, // how strongly the board turns toward the fall line (keeps you in the gully)
  maxHeading: 1.35, // rad from straight downhill, prevents riding uphill
  stallSpeed: 3, // m/s: climbing below ~this (+6) the edge lets go and gravity turns you downhill
  // Never a dead stop: below creepSpeed the rider skates on (back-foot pushes), up to
  // creepAccel against the slope, so a dip too shallow to see can't hold them. The
  // heading clamp keeps it pointing downhill, so it always leads out toward the fall line.
  creepSpeed: 2.5, // m/s
  creepAccel: 4, // m/s^2

  // Air
  launchEps: 0.002, // m the ballistic path must clear the ground by to go airborne
  ollieImpulse: 5.6, // m/s added to vertical speed (~1.6 m pop on flat ground)
  kickerPop: 3.6, // m/s extra vertical when leaving a kicker lip (the rider pops it)
  // Hang time: on popped airs (ollies, kickers) gravity eases off near the top of the
  // arc, where the vertical speed relative to the slope below is small. Cliff drops keep
  // full gravity: their landings are shaped to the plain ballistic path.
  hangGravity: 0.55, // share of g at the very top of the arc
  hangBand: 3, // m/s of relative vertical speed over which gravity returns to full
  hangMax: 1.3, // s: the hang is for the first arc only, never a whole cliff drop
  ollieKickerPop: 0.5, // share of the kicker pop kept when you also ollie off the lip
  airTurnRate: 0.6,
  airDrag: 0.0009,
  landingRetention: 0.97,

  // Wingsuit (Q / the wing button). A point-mass glider: lift perpendicular to the
  // velocity (in the vertical plane), drag against it, both ~ v^2. Lift does no work,
  // so diving and pulling up trades height for speed and back: only drag loses energy.
  // Glide ratio wingLift / wingDrag = 3.15 (a 0.317 glide slope). What you feel is the
  // sink relative to the snow: ~0.4 m/s over a cruise slope (0.30), climbing away over
  // a steep one (0.50), down quickly over flats (0.15). Steady glide ~26 m/s (93 km/h).
  // Playtests: 2.4 "falls too quickly". The flip side of a glide this flat: flights can
  // last minutes (the soft ceiling below keeps them near the terrain).
  wingLift: 0.014,
  wingDrag: 0.00444,
  wingMaxLift: 3.8, // x g: how hard a pull-out can turn the flight path upward (only bites at speed)
  // Soft ceiling: lift fades by up to wingCeilingCut between these heights above the
  // snow, so a long glide or a held flare settles at ~30-55 m instead of climbing
  // hundreds of metres over steep stretches. Swoops low down are unaffected.
  wingCeiling: [25, 70], // m above the snow
  wingCeilingCut: 0.6,
  wingOpenTime: 0.35, // s for the wings to fill; lift and drag ramp in with them
  wingTurnRate: 1.3, // rad/s
  wingBank: 0.9, // rad of visual bank at full steer
  // In the air (wingsuit, and ballistic after folding) you may turn further off the fall
  // line than on the board (maxHeading 1.35): 2.1 rad (~120 deg) lets you cut across the
  // valley and over its walls. Landing clamps back to maxHeading.
  // W / S in the wingsuit, multipliers at full input: lift x (1 - diveLift) or
  // x (1 + flareLift), drag likewise.
  // Dive: lift x -0.35, drag x 0.6: the suit pushes the flight path down, so full W
  // tips a glide over to ~60 deg in 2 s and straight down in ~4 s (the push fades out
  // near vertical). Playtests: x 0.15, then x 0.03, were not steep enough.
  // Flare: lift x 2.1, drag x 1.15: mostly lift, so pulling out of a dive turns the
  // speed into height (free air: a 5 s dive then an 8 s flare climbs ~26 m off its low
  // point). Held, it slows to a floaty ~20 m/s glide sinking ~4 m/s.
  // Playtest: flare drag x 2.3 braked harder than gravity at dive speed: no rise.
  diveLift: 1.35,
  diveDrag: 0.4,
  // A gamey push along the flight path while diving, so even a short dip builds real speed
  // (the soft ceiling leaves only a few seconds of height). Scaled by the dive input and
  // by how steeply the path points down; fades in over diveRushIn, out over diveRushOut.
  diveRush: 4.5, // m/s^2
  diveRushIn: [28, 38], // m/s
  diveRushOut: [52, 68], // m/s
  flareLift: 1.1,
  flareDrag: 0.15,
  // Touching down from the wingsuit (still flying, or folded earlier in the same air)
  // throws the rider forward: + wingLandBoost m/s, scaled by flight time between
  // wingBoostTime (so an ollie + Q spam on the snow earns almost nothing), capped at
  // maxSpeed. For wingBoostHold s afterwards drag is cut (x 0.4, easing back), so the
  // boost carries instead of bleeding off in a second or two.
  wingLandBoost: 14, // m/s (~50 km/h)
  wingBoostTime: [1.5, 4], // s of wingsuit flight for none .. full boost
  wingBoostHold: 3, // s
  wingPitch: 1.0, // rad of visual nose-down at full dive (nose-up at full flare: 0.5)
  wingMaxHeading: 2.1,

  // Board dive: folding the wings high above the snow (Q again, at least proneMinHeight
  // up) lays the rider flat on the board, holding its rails. A streamlined, fast-sinking
  // glider: little lift, very little drag and extra gravity, so it drops much quicker
  // than the wingsuit but turns that drop into speed (~150-210 km/h). W / S steepen /
  // flatten it with the wingsuit's dive / flare multipliers. proneRise s before impact
  // (or below proneRise m) the rider gets up into a deep squat for the landing.
  proneMinHeight: 9, // m above the snow
  proneLift: 0.009,
  proneDrag: 0.0018,
  proneMaxLift: 0.85, // x g
  proneGravity: 1.4, // x g
  // Streamlined on the board it accelerates forward on top of what the drop gives
  // (a gamey push: gravity alone only adds ~4 m/s per second in a shallow dive),
  // fading out between these horizontal speeds.
  proneThrust: 3, // m/s^2
  proneThrustFade: [42, 62], // m/s
  proneTurnRate: 0.9, // rad/s
  proneRise: [0.6, 2.5], // s to impact, m above the snow
  diveCarry: 0.6, // share of the total speed a landing out of the wingsuit keeps at least
  overSpeed: 66, // m/s (~238 km/h): landing cap after a dive or boost; ride drag bleeds anything over maxSpeed
  microAir: 0.22, // s; shorter airs are treated as bumps (no landing fx, trail continues)

  // Nitro (E / the nitro button, once full). Good jumps charge it: each landing adds
  // nitroPerJump x smoothstep(nitroJump) of the air's peak height above the snow, so a
  // plain ollie on the flat (peaks ~1.7 m) or a small kicker (~2.5 m) earns ~nothing, a
  // medium one (~4 m) nearly the full share, a large one, a drop, or an ollie off a small
  // kicker the full share: about 5-6 good jumps fill it (~8 typical ones). Wingsuit flights don't count (they're jumps, not flights). Fired, the
  // back jets push for nitroTime s: + nitroAccel m/s^2 along the travel direction (on the
  // snow, in the air and in the wingsuit), fading out toward nitroMaxSpeed. Afterwards the
  // usual over-top-speed low drag lets it bleed off. Sim (track rider, firing at full): ~1 full charge per 4 km.
  nitroPerJump: 0.18,
  nitroJump: [2, 4.5], // m of peak height above the snow: none .. full share
  nitroTime: 5, // s
  nitroAccel: 16, // m/s^2
  nitroMaxSpeed: 66, // m/s (~238 km/h, = overSpeed)

  // Props never end a run: touching one slides you around it, keeping this much speed.
  deflectKeep: 0.96,
  wallSlope: 0.9, // ground climbing steeper than this along the heading is a wall: glance off
  wedgeTime: 0.2, // s of contact (props or rock faces) that counts as wedged
  contactGap: 0.15, // s without contact before the wedge timer resets (contact flickers in a pocket)
  ghostTime: 0.35, // s the rider then passes through props

  riderRadius: 0.4,
};

// Tricks: purely visual, never touch the physics. When Space pops an ollie, the player
// predicts the air (Player.predictAir: same gravity and hang as AirState) and, with
// some chance, the rider throws a trick that fits in it with landMargin s to spare.
// Off a kicker the chance is much higher. Q pressed mid-trick waits for it to finish.
export const TRICK = {
  chanceFlat: 0.92, // per jump on open snow whose air fits a trick (~75% of all jumps overall)
  chanceKicker: 1, // per jump off a kicker lip (kickerWeight > kickerAt)
  kickerAt: 0.4,
  landMargin: 0.2, // s between the end of the trick and the landing (predicted)
  // dur: s (quick); minPeak: m above the snow the air must reach; weight: pick odds.
  list: [
    { name: 'ollie', dur: 0.42, minPeak: 0.8, weight: 1 },
    { name: 'kickflip', dur: 0.48, minPeak: 1.2, weight: 1.4 },
    { name: 'heelflip', dur: 0.48, minPeak: 1.2, weight: 1.1 },
    { name: 'shoveit', dur: 0.45, minPeak: 1.1, weight: 1.1 }, // 360 shove-it
    { name: 'treflip', dur: 0.58, minPeak: 1.4, weight: 0.9 }, // 360 flip
    { name: 'spin360', dur: 0.68, minPeak: 2.2, weight: 1.2 }, // frontside 360
    { name: 'backflip', dur: 0.72, minPeak: 2.6, weight: 1.3 },
    { name: 'frontflip', dur: 0.72, minPeak: 2.6, weight: 1.1 }, // forward flip
    { name: 'backspin', dur: 0.68, minPeak: 2.2, weight: 1.1 }, // backside 360 (the other way round)
    { name: 'spin720', dur: 0.95, minPeak: 3.6, weight: 0.8 }, // two full turns: big air only
    { name: 'indy', dur: 0.55, minPeak: 1.3, weight: 1.3 }, // tuck and grab the board, held
    { name: 'superman', dur: 0.6, minPeak: 1.6, weight: 1.0 }, // board kicked out behind, arms wide
  ],
};

export const WORLD = {
  chunkLength: 64, // m along the fall line
  chunkWidth: 220, // m across (the mesh follows the valley centreline)
  slope: 0.3, // cruise gradient (~17 deg); the start and everything behind it use this

  // Two centrelines. The VALLEY wanders gently (mesh, walls, far peaks follow it).
  // The TRACK (the run, kickers, corridor props) zig-zags across the valley floor
  // between waypoints `trackWaypoint` m apart: up to ~40 deg off the fall line, so you
  // have to carve to stay on it. Gravity pulls you straight down the fall line.
  meanderLong: 30, // m, valley sweep, wavelength ~2.7 km
  meander1: 12, // m, valley wander, wavelength ~1.2 km
  trackWaypoint: 140, // m between track waypoints (one bend per waypoint)
  trackAlternate: 0.82, // chance the next bend swings to the other side
  trackHalfWidth: 10, // m of track floor either side of the track centre
  trackDepth: 0.5, // m the track is worn into the valley floor (very soft banks: they
  // must not steer you; trees lining the edges show where it goes)

  // Ledge passages: when the track swings away and comes back across the straight
  // line, the ground outside the bend becomes a bench that rises above the track.
  // Miss the turn and you ride straight on across the bench and drop off its edge,
  // back onto the track where it comes back under you.
  ledgeChance: 1, // per candidate bend (every third bend)
  ledgeHeight: [7, 11], // m
  ledgeMinD: 450,

  // The run is a seeded sequence of sections, each `sectionLength` long. Slope changes
  // over `slopeBlend` m (short: a flat into a steep is a real roll-over you can float
  // off); everything else blends over `sectionBlend` m. slope = gradient, width =
  // valley width factor, wall = wall height factor, swing = max track offset (m).
  sectionLength: 280,
  sectionBlend: 100,
  slopeBlend: 40,
  sections: {
    cruise: { slope: 0.3, width: 1.0, wall: 1.0, swing: 30, weight: 3 },
    steep: { slope: 0.5, width: 0.85, wall: 1.2, swing: 20, weight: 2 },
    flat: { slope: 0.15, width: 1.15, wall: 0.85, swing: 34, weight: 1.5 },
    basin: { slope: 0.24, width: 1.6, wall: 0.8, swing: 42, weight: 1.2 },
    gorge: { slope: 0.34, width: 0.42, wall: 1.6, swing: 4, weight: 1.3 },
    cliff: { slope: 0.3, width: 1.0, wall: 1.0, swing: 8, weight: 2 },
  },
  // Ground types, picked per section. noise = lumpiness, ripple = wind ripples (m),
  // mogul = mogul height (m), rock = rock-band terracing on the walls (0..1),
  // drag / grip = subtle physics multipliers (drag on speed, grip on turn rate).
  grounds: {
    groomed: { noise: 0.35, ripple: 0, mogul: 0, rock: 0.25, drag: 0.93, grip: 1.08, weight: 2 },
    powder: { noise: 1.15, ripple: 0.16, mogul: 0, rock: 0.3, drag: 1.06, grip: 0.95, weight: 2 },
    moguls: { noise: 0.7, ripple: 0, mogul: 0.3, rock: 0.25, drag: 1.03, grip: 1.0, weight: 1.2 },
    rocky: { noise: 1.0, ripple: 0.05, mogul: 0, rock: 0.85, drag: 1.0, grip: 1.0, weight: 1.3 },
  },
  // Cliff band: a short rock face, then a landing that follows the flight path of a
  // rider at `cliffDesignSpeed` (so every slower rider meets it at a shallow angle),
  // then a long concave run-out back to the section slope. Heights stay continuous.
  cliffFace: [9, 14], // m drop of the face (min, max)
  cliffFaceLength: 6, // m along the fall line
  cliffDesignSpeed: 31, // m/s horizontal
  cliffLanding: 60, // m of parabolic landing after the lip
  cliffRunout: 60, // m back to the section slope
  cliffMinD: 700, // no cliffs before this distance
  // Steps: a sharp roll-over into a short steep pitch, across the valley.
  stepChance: 0.5, // per non-cliff section
  stepHeight: [4, 8], // m
  stepLength: 18, // m
  stepMinD: 400,

  kickerCell: 100, // at most one kicker per cell (run-in + ramp + landing + run-out must fit; the cell is the binding limit on frequency)
  kickerChance: 1,
  // Three kicker sizes. len = ramp length (m), lip = slope of the lip relative to the
  // run (the ramp is a parabola, so its height is lip * len / 2), hw = half-width (m).
  // Peak air above the snow (track rider, no ollie): small ~1.5-2.5 m, medium ~3-4 m,
  // large ~5-7 m. Landings stay soft: impact ~ sqrt(2 g peak), 12 m/s at 7 m.
  kickerSizes: [
    { name: 'small', weight: 0.2, len: [7, 9], lip: [0.1, 0.14], hw: [3.5, 4.5] },
    { name: 'medium', weight: 0.4, len: [11, 14], lip: [0.17, 0.22], hw: [4.5, 5.5] },
    { name: 'large', weight: 0.4, len: [16, 20], lip: [0.24, 0.3], hw: [5.5, 7] },
  ],
  kickerSpread: 6, // max lateral offset from the track centre
  rollerCell: 260,
  rollerChance: 0.5,
  safeStart: 90, // no corridor obstacles before this distance
  // Landmarks (world/landmarks.js): rare one-off set pieces, at most one per chunk.
  // chance = share of chunks that roll one; weights pick which (each ~every 3-4 km).
  // A roll whose piece finds no valid spot in the chunk leaves it empty.
  landmarkChance: 0.22,
  landmarkMinD: 220, // m: none in the first stretch
  landmarkWeights: {
    lift: 1.5, hut: 1.5, chapel: 1, igloo: 1, snowman: 1, snowcat: 1, cairn: 1, watchtower: 1, arch: 0.9, balloon: 1,
    wreck: 1, observatory: 1, mammoth: 1, henge: 1, saucer: 1,
  },
  // Distance-gated specials: a type joins the weighted roll only in chunks from this
  // distance on (m). It is not placed at the threshold, it just becomes possible there and
  // keeps its normal odds after. Types not listed are available from landmarkMinD.
  landmarkUnlockD: { wreck: 1000, observatory: 5000, mammoth: 10000, henge: 15000, saucer: 20000 },
};

export const CAMERA = {
  fovBase: 62, // vertical FOV on landscape screens
  // Aspect-aware framing. Phones play in landscape (~2.2:1), where a fixed vertical FOV
  // would show ~105 deg horizontally (fisheye): maxHFov narrows the vertical FOV there.
  // minHFov / portraitLift only matter for narrow desktop windows.
  minHFov: 60,
  maxHFov: 92,
  maxFov: 100,
  portraitLift: 1.6,
  fovBoost: 8, // §5: +5..8 deg at speed
  springK: 38, // follow spring stiffness
  springZeta: 0.85, // slightly under-damped: soft and alive
  swayDist: 0.8, // m the camera slides to the outside of a carve
  swayRoll: 0.03, // rad of roll at full carve
  dist: 6.2,
  distBoost: 2.0,
  height: 2.6,
  heightBoost: 0.7,
  minClearance: 1.1, // m above terrain
  lagSpeed: 27, // m/s: the follow lag stops growing past this speed (dives, boosts)
  diveLagSpeed: 10, // m/s: the same in the board dive (the camera closes in)
  wingDist: 0.6, // m further back while the wingsuit is open
  wingHeight: 1.5, // m higher: look down onto the back and the spread wings
  // Upper end (snapshot.rush, see PHYS.rushSpeed): on top of fovBoost the view widens by
  // up to fovRush deg (less on wide phones, whose base FOV is narrower) and the camera
  // moves rushDist m closer, so the snow streams past.
  fovRush: 6,
  rushDist: 0.8,
  // Buffeting at high speed (wind), fading in between these speeds (m/s).
  buffetSpeed: [34, 60],
  buffet: 0.034, // m
  buffetRoll: 0.008, // rad
};
