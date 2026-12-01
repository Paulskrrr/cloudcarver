// Prop geometry (§4): built once from primitives, coloured per vertex, instanced by
// world/obstacles.js. No textures: snow caps, frosting and rock facets are all colour.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from './palette.js';
import { hash3 } from '../core/rng.js';

const col = (hex) => new THREE.Color(hex);
const SNOW = col(PALETTE.snowLit);
const SNOW_SHADE = col(PALETTE.snowShade);
const PINE_DARK = col(PALETTE.pineDark);
const PINE_LIGHT = col(PALETTE.pineLight);
const TRUNK = col(PALETTE.trunk);
const SLATE = col(PALETTE.rockBoulder);
const TERRACOTTA = col(PALETTE.rockCliff);
// Underside of a pine tier: the dark sage a little deeper (it sits in its own shade).
const PINE_UNDER = PINE_DARK.clone().multiplyScalar(0.72);
// Snow on a tier's underside lip catches less light: a hint of periwinkle.
const FROST_EDGE = SNOW.clone().lerp(SNOW_SHADE, 0.18);

function painted(geo, color) {
  geo.deleteAttribute('uv');
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    c[i * 3] = color.r;
    c[i * 3 + 1] = color.g;
    c[i * 3 + 2] = color.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/**
 * Indexed lathe with per-ring colour and a per-vertex vertical wobble ("drips").
 * rings: [{ r, y, c: Color, drip }]; a ring with r = 0 closes the top as a fan.
 * Smooth normals across rings give the soft, sculpted bevels; colour changes between
 * adjacent rings are the frosting edges. Returned non-indexed for merging.
 */
function lathe(rings, seg, seed) {
  const pos = [];
  const colr = [];
  const idx = [];
  const start = [];
  for (let k = 0; k < rings.length; k++) {
    const R = rings[k];
    start.push(pos.length / 3);
    const n = R.r === 0 ? 1 : seg;
    for (let s = 0; s < n; s++) {
      const a = (s / seg) * Math.PI * 2;
      const dy = R.drip ? R.drip * (hash3(seed, s, 7) - 0.35) : 0;
      pos.push(Math.cos(a) * R.r, R.y + dy, Math.sin(a) * R.r);
      colr.push(R.c.r, R.c.g, R.c.b);
    }
  }
  for (let k = 0; k < rings.length - 1; k++) {
    const a0 = start[k];
    const b0 = start[k + 1];
    const top = rings[k + 1].r === 0;
    for (let s = 0; s < seg; s++) {
      const s1 = (s + 1) % seg;
      if (top) idx.push(a0 + s, b0, a0 + s1);
      else idx.push(a0 + s, b0 + s, a0 + s1, a0 + s1, b0 + s, b0 + s1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const out = g.toNonIndexed();
  g.dispose();
  return out;
}

/**
 * One pine tier: a soft-bevelled skirt with a rounded lip, its upper half under a
 * thick rounded frosting cap whose edge droops in little drips. y0 = bottom of the lip.
 */
function tier(y0, R, H, foliage, seg, lod, seed, top) {
  const rings = [];
  if (lod > 0) rings.push({ r: 0.3 * R, y: y0 + 0.24 * H, c: PINE_UNDER }); // underside
  rings.push({ r: 0.9 * R, y: y0, c: lod > 0 ? PINE_UNDER : foliage });
  rings.push({ r: R, y: y0 + 0.09 * H, c: foliage }); // bevelled lip
  rings.push({ r: 0.62 * R, y: y0 + 0.42 * H, c: foliage, drip: 0.16 * H });
  // Frosting: overhangs the foliage (a thick layer, not a paint line), droops in
  // drips, then a fat rounded shoulder and a domed crown.
  rings.push({ r: 0.7 * R, y: y0 + 0.38 * H, c: FROST_EDGE, drip: 0.16 * H });
  rings.push({ r: 0.62 * R, y: y0 + 0.55 * H, c: SNOW }); // the cap bulges out...
  if (lod > 0 || top) rings.push({ r: 0.4 * R, y: y0 + (top ? 0.76 : 0.72) * H, c: SNOW }); // ...and rounds over
  rings.push({ r: 0, y: y0 + (top ? 0.95 : 0.82) * H, c: SNOW });
  return lathe(rings, seg, seed);
}

/**
 * Pine variants. Each returns { geometry, height, footRadius } at scale 1, base at y = 0.
 *   0 classic: three tiers, dark below and mint above (~4.6 m)
 *   1 tall:    four slender tiers (~6 m), grove centres
 *   2 young:   two squat tiers (~3 m), grove edges and singles
 * lod 0 = mobile (7 sides, fewer rings), 1 = desktop (9 sides, underside + extra bevel ring).
 */
export function buildPineVariants(lod) {
  const seg = lod > 0 ? 8 : 7;
  const defs = [
    { trunk: [0.24, 1.0], tiers: [[0.75, 1.7, 2.1, PINE_DARK], [1.95, 1.3, 1.85, PINE_DARK], [3.05, 0.92, 1.6, PINE_LIGHT]] },
    {
      trunk: [0.2, 1.1],
      tiers: [[0.85, 1.3, 1.9, PINE_DARK], [1.95, 1.08, 1.75, PINE_DARK], [3.0, 0.84, 1.6, PINE_LIGHT], [4.0, 0.6, 1.55, PINE_LIGHT]],
    },
    { trunk: [0.2, 0.7], tiers: [[0.5, 1.4, 1.6, PINE_LIGHT], [1.4, 0.95, 1.45, PINE_LIGHT]] },
  ];
  return defs.map((def, v) => {
    const [tr, th] = def.trunk;
    const parts = [painted(new THREE.CylinderGeometry(tr * 0.75, tr, th, lod > 0 ? 7 : 5, 1, true).translate(0, th / 2 - 0.1, 0), TRUNK)];
    let height = 0;
    def.tiers.forEach(([y0, R, H, c], t) => {
      const top = t === def.tiers.length - 1;
      parts.push(tier(y0, R, H, c, seg, lod, 31 * v + t, top));
      height = Math.max(height, y0 + 0.97 * H);
    });
    const geometry = mergeGeometries(parts);
    for (const p of parts) p.dispose();
    return { geometry, height, footRadius: def.tiers[0][1] };
  });
}

/**
 * Small snowy shrub, ~0.9 m: a sage cushion under a snow mound, with a few bare twigs
 * poking through. Smooth-shaded, ~70 triangles. Base at y = 0.
 */
export function buildShrubGeometry() {
  const blob = (r, x, y, z, sy, c, snowAbove) => {
    const g = new THREE.IcosahedronGeometry(r, 0).scale(1, sy, 1).translate(x, y, z);
    // Paint by height: the upper part of each blob is snow (a rounded cap).
    const p = g.attributes.position;
    const cc = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const k = p.getY(i) > snowAbove ? SNOW : c;
      cc.set([k.r, k.g, k.b], i * 3);
    }
    g.deleteAttribute('uv');
    g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    return g;
  };
  const twig = (h, x, z, lean, yaw) =>
    painted(
      new THREE.ConeGeometry(0.05, h, 4, 1, true)
        .translate(0, h / 2, 0)
        .rotateZ(lean)
        .rotateY(yaw)
        .translate(x, 0.2, z),
      TRUNK,
    );
  const parts = [
    blob(0.55, 0, 0.18, 0, 0.75, PINE_DARK, 0.3),
    blob(0.42, 0.42, 0.12, 0.18, 0.7, PINE_LIGHT, 0.2),
    blob(0.38, -0.3, 0.08, 0.32, 0.6, SNOW, -1),
    twig(0.95, 0.1, -0.15, 0.35, 0.4),
    twig(0.75, -0.2, -0.05, 0.5, 2.3),
    twig(0.8, 0.25, 0.1, 0.45, 4.4),
  ];
  // Weld shared corners so each blob gets smooth normals (colour seams stay split).
  const flat = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)));
  for (const p of parts) p.dispose();
  flat.deleteAttribute('normal');
  const merged = mergeVertices(flat, 1e-4);
  flat.dispose();
  merged.computeVertexNormals();
  return merged;
}

/** A displaced icosahedron (non-indexed, position only), placed and scaled. */
export function rockPiece(detail, seed, amp, sx, sy, sz, ox, oy, oz, lean) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // Displace by position: shared corners move together, so faces stay closed.
    const k = 1 - amp / 2 + amp * hash3(seed, Math.round(x * 1000), Math.round(y * 1000) * 31 + Math.round(z * 1000));
    x *= k * sx; y *= k * sy; z *= k * sz;
    x += lean * y;
    pos.setXYZ(i, x + ox, y + oy, z + oz);
  }
  return g;
}

/**
 * Faceted rock (§4: low-poly icosahedrons, vertex displacement, flat shading), about
 * unit size with a flattened base at y ~ -0.35 (sits buried in snow). Faces whose normal
 * points up get a snow cap; the rest get the rock colour with a small per-face tone
 * jitter so the planes read.
 *   'boulder' = one rounded slate-violet stone (80 faces)
 *   'outcrop' = a craggy terracotta crag: a leaning main block and two lower shoulders
 *               (120 faces), for rock bands, spines and cliff faces
 */
export function buildRockGeometry(kind = 'boulder') {
  const outcrop = kind === 'outcrop';
  const seed = outcrop ? 11 : 7;
  const parts = outcrop
    ? [
        rockPiece(1, seed, 0.45, 0.85, 1.0, 0.75, -0.1, 0.05, 0, 0.22),
        rockPiece(0, seed + 1, 0.5, 0.6, 0.55, 0.6, 0.62, -0.15, 0.25, 0.1),
        rockPiece(0, seed + 2, 0.5, 0.5, 0.45, 0.55, -0.55, -0.2, -0.3, -0.1),
      ]
    : [rockPiece(1, seed, 0.3, 1, 1, 1, 0, 0, 0, 0)];
  const geo = parts.length > 1 ? mergeGeometries(parts) : parts[0];
  if (parts.length > 1) for (const p of parts) p.dispose();
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < -0.35) pos.setY(i, -0.35 + (y + 0.35) * 0.3); // flat base (buried in snow)
  }
  geo.computeVertexNormals(); // flat: non-indexed, one normal per face
  const nrm = geo.attributes.normal;
  const c = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();
  for (let f = 0; f < pos.count; f += 3) {
    const ny = nrm.getY(f);
    const h = hash3(seed + 1, f, 3);
    if (ny > (outcrop ? 0.6 : 0.55)) tmp.copy(SNOW).lerp(SNOW_SHADE, h * 0.12);
    else if (outcrop) tmp.copy(h < 0.25 ? SLATE : TERRACOTTA).multiplyScalar(0.88 + 0.22 * hash3(seed + 2, f, 5));
    else tmp.copy(SLATE).multiplyScalar(0.88 + 0.24 * h);
    for (let k = 0; k < 3; k++) c.set([tmp.r, tmp.g, tmp.b], (f + k) * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}
