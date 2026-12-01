// Single source of colour truth. Mirrors docs/ART_STYLE.md.
export const PALETTE = {
  skyZenith: 0x3d6fb6,
  skyHorizon: 0xcfe3f3,
  sunGlow: 0xfff1d6,
  snowLit: 0xf4f8fc,
  snowGroomed: 0xffffff,
  snowShade: 0xb9cde4,
  kicker: 0xa9c6ea,
  rock: 0x5d6270,
  pineDark: 0x1f4a3c,
  pineLight: 0x2f6b4f,
  trunk: 0x5a3d2b,
  snowCap: 0xeef4fa,
  riderJacket: 0xff5a36,
  riderPants: 0x2b2f45,
  board: 0xffd23f,
  helmet: 0xf4f4f4,
  goggles: 0x1b1d26,
  trail: 0x9fbbdc,
  puff: 0xffffff,

  hemiSky: 0xcfe3ff,
  hemiGround: 0xe8eef6,
  sun: 0xfff3e0,
};

export const LIGHT = {
  hemiIntensity: 0.95,
  sunIntensity: 1.55,
  // Direction the sunlight comes FROM (normalised in lighting.js): behind-right and high.
  sunDir: [0.45, 0.8, 0.4],
};
