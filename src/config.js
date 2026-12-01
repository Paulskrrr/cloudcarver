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

  riderRadius: 0.4,
};

export const WORLD = {
  chunkLength: 64, // m along the fall line
  chunkWidth: 220, // m across
  slope: 0.3, // base gradient (~17 deg)
  meander1: 16,
  meander2: 7,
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
