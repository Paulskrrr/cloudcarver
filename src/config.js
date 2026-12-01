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

  // Air
  launchEps: 0.002, // m the ballistic path must clear the ground by to go airborne
  ollieImpulse: 3.8, // m/s added to vertical speed
  airTurnRate: 0.6,
  airDrag: 0.0009,
  landingRetention: 0.97,
  microAir: 0.22, // s; shorter airs are treated as bumps (no landing fx, trail continues)

  // Props never end a run: touching one slides you around it, keeping this much speed.
  deflectKeep: 0.96,
  wedgeTime: 0.2, // s of continuous contact that counts as wedged between props
  ghostTime: 0.35, // s the rider then passes through props

  riderRadius: 0.4,
};

export const WORLD = {
  chunkLength: 64, // m along the fall line
  chunkWidth: 220, // m across (the mesh follows the corridor centreline)
  slope: 0.3, // cruise gradient (~17 deg); the start and everything behind it use this
  // Corridor centreline: a long sweep + two shorter meanders scaled per section.
  meanderLong: 30, // m, wavelength ~2.7 km
  meander1: 18, // m, wavelength ~1.2 km
  meander2: 8, // m, wavelength ~520 m

  // The run is a seeded sequence of sections, each `sectionLength` long. Neighbours
  // blend over the first `sectionBlend` m of a section (slope, width, ground...), so
  // speed changes feel like flow. slope = gradient, width = gully width factor,
  // wall = wall height factor, meander = curve factor, weight = how often it appears.
  sectionLength: 280,
  sectionBlend: 120,
  sections: {
    cruise: { slope: 0.3, width: 1.0, wall: 1.0, meander: 1.0, weight: 3 },
    steep: { slope: 0.4, width: 0.85, wall: 1.15, meander: 0.8, weight: 2 },
    flat: { slope: 0.17, width: 1.15, wall: 0.85, meander: 0.7, weight: 1.5 },
    bowl: { slope: 0.25, width: 1.75, wall: 0.8, meander: 0.5, weight: 1.2 },
    gully: { slope: 0.32, width: 0.62, wall: 1.35, meander: 1.6, weight: 1.5 },
    cliff: { slope: 0.28, width: 1.0, wall: 1.0, meander: 0.4, weight: 1.1 },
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
  cliffFace: [7, 10], // m drop of the face (min, max)
  cliffFaceLength: 6, // m along the fall line
  cliffDesignSpeed: 31, // m/s horizontal
  cliffLanding: 52, // m of parabolic landing after the lip
  cliffRunout: 60, // m back to the section slope
  cliffMinD: 700, // no cliffs before this distance

  kickerCell: 220, // at most one kicker per cell (ramp + landing + run-out must fit)
  kickerChance: 0.85,
  kickerSpread: 12, // max lateral offset from corridor centre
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
