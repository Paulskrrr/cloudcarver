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
  maxSpeed: 32,
  startSpeed: 7,

  // Steering
  turnRateLow: 2.1, // rad/s at low speed
  turnRateHigh: 1.1, // rad/s at top speed
  fallLinePull: 2.6, // how strongly the board turns toward the fall line (keeps you in the gully)
  maxHeading: 1.35, // rad from straight downhill, prevents riding uphill
  stallSpeed: 3, // m/s: climbing below ~this (+6) the edge lets go and gravity turns you downhill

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
  microAir: 0.22, // s; shorter airs are treated as bumps (no landing fx, trail continues)

  // Props never end a run: touching one slides you around it, keeping this much speed.
  deflectKeep: 0.96,
  wallSlope: 0.9, // ground climbing steeper than this along the heading is a wall: glance off
  wedgeTime: 0.2, // s of contact (props or rock faces) that counts as wedged
  contactGap: 0.15, // s without contact before the wedge timer resets (contact flickers in a pocket)
  ghostTime: 0.35, // s the rider then passes through props

  riderRadius: 0.4,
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

  kickerCell: 220, // at most one kicker per cell (ramp + landing + run-out must fit)
  kickerChance: 0.85,
  kickerSpread: 6, // max lateral offset from the track centre
  rollerCell: 260,
  rollerChance: 0.5,
  safeStart: 90, // no corridor obstacles before this distance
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
};
