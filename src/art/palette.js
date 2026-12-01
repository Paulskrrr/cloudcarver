// Single source of colour truth. Values from docs/ART_STYLE.md (§2, §3).
export const PALETTE = {
  // Primary palette
  snowLit: 0xf7f8fc, // Soft Cream White
  snowShade: 0x94a3e8, // Calm Periwinkle
  rockCliff: 0xc86d51, // Warm Terracotta
  rockBoulder: 0x6d6a8a, // Muted Slate-Violet
  pineDark: 0x4e8c87, // Deep Teal-Sage
  pineLight: 0x6ba89e, // Soft Mint-Sage
  mustard: 0xf2b84b, // Accent: rails & markers
  coral: 0xee6c5b, // Accent: ramps & trim
  cyan: 0x5cc8d7, // Accent: boost & emissives

  // Sky & atmosphere
  skyZenith: 0x6c9be0, // Calm Cerulean
  skyMid: 0xc5b9e8, // Soft Lilac
  skyHorizon: 0xfbd1b7, // Warm Apricot / Peach (also the fog colour)

  // Lights
  hemiSky: 0xb8d0f5,
  hemiGround: 0xf5e6dc,
  sun: 0xfff3e0,

  // FX
  trail: 0xc5d1f5,

  // Not in the spec palette: chosen to sit inside it
  trunk: 0x8a6a5c, // muted warm brown (tree trunks)
  boardBase: 0x3e3a5c, // dark slate, glossy snowboard base
  visor: 0x2f3a5e, // helmet visor, glossy

  // Rider colours (astro-snowboarder suit). Not in the spec palette: a cool white that
  // separates from the cream snow, and a warm orange between the coral and mustard.
  riderSuit: 0xeceef5, // suit, helmet shell, pack, gloves
  riderSuitShade: 0xb9bfd6, // small seams / pack ribs
  riderAccent: 0xf47a32, // orange panels, cuffs, stripes, helmet trim
  riderBoard: 0xf0702a, // orange snowboard deck
  riderDark: 0x4a4766, // soles, highbacks, hoses, chest readout
  wing: 0xf47a32, // wingsuit membrane (the suit's orange)
  wingEdge: 0xd8561f, // its trailing edge, a shade deeper

  // Landmarks (world/landmarks.js). Not in the spec palette: warm, muted, inside it.
  wood: 0xa8775c, // log walls, poles
  woodDark: 0x6e4f48, // roof boards, doors, frames
  stone: 0x9a93ad, // plinths, chimneys (a light slate-violet)
  plaster: 0xf1e7da, // chapel walls, balloon cream gores
  steel: 0x7b7f9e, // lift towers and chairs
  glow: 0xffc27a, // lit windows, headlights
  // Distance-gated specials.
  hull: 0xc4c7da, // weathered aluminium (plane wreck, saucer)
  hullPaint: 0xd98f7e, // sun-faded red livery stripe
  rust: 0xa66f5a, // corrosion patches
  bone: 0xeadfc8, // mammoth bones
};

// Side mountains (art/mountains.js): per-pixel low-poly shading off the valley floor.
export const MOUNTAIN = {
  facet: [11, 8], // m: triangle lattice cell (across, along the fall line)
  relief: 0.6,
  massif: [46, 30], // m: a second, larger lattice for the big planes of the flank
  massifRelief: 0.4, // how far a facet tilts the shading normal
  rockSteep: 0.23, // rock where 1 - normal.y passes this (smaller: more rock)
  ribs: 0.3, // how much the broad noise moves that threshold (ribs and snow chutes)
  strata: 7, // m of height per rock layer
  slope: 0.3, // the base slope the strata follow (WORLD.slope)
  bounce: 0xffd9c0, // soft warm light from down-valley, for the faces away from the sun
  bounceIntensity: 0.34,
  bounceDir: [-0.65, 0.4, -0.65], // toward the light
};

// Aerial perspective (art/mountains.js installAir): THREE.Fog from near .. fogFar.
export const AIR = {
  haze: 0xb9b6e6, // the middle distance turns this lilac...
  melt: [0.55, 1.0], // ...and over this range of the fog factor into the horizon colour
  near: 0.3, // share of fogFar where the fog starts
};

export const LIGHT = {
  hemiIntensity: 0.9,
  sunIntensity: 1.4,
  // Direction the sunlight comes FROM (normalised in lighting.js). Low (~34 deg) from
  // the right, straight across the slope: it sculpts the undulations, shadows fall
  // sideways, and the rider stays half-lit as seen from the chase camera.
  sunDir: [0.8, 0.55, -0.1],
  exposure: 1.05,
};

/** Material finishes (§2). */
export const FINISH = {
  matte: 0.82, // snow
  matteRock: 0.88,
  matteFoliage: 0.8,
  semiMatte: 0.45, // accents
  glossy: 0.15, // goggle visor, board base, ice
  emissive: 1.2,
  rimStrength: 0.22, // Fresnel sheen on snow
};
