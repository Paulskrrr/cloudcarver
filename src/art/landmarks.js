// Landmark geometry: rare one-off set pieces placed by world/landmarks.js. Like the
// props, each is built once from primitives, coloured per vertex (no textures) and
// drawn instanced. Parts that glow (lit windows, headlights) are a separate kit drawn
// with the self-lit `glow` material at the same transform.
//
// Every piece is modelled at scale 1 with its base at y = 0 and its front facing +z.
// Plinths, legs and posts reach below 0 so they still meet sloping snow.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from './palette.js';
import { hash3 } from '../core/rng.js';
import { rockPiece } from './props.js';

const C = (hex) => new THREE.Color(hex);
const SNOW = C(PALETTE.snowLit);
const SHADE = C(PALETTE.snowShade);
const SNOW_EDGE = SNOW.clone().lerp(SHADE, 0.18);
const ICE = SNOW.clone().lerp(C(PALETTE.cyan), 0.25);
const WOOD = C(PALETTE.wood);
const WOOD_L = WOOD.clone().lerp(SNOW, 0.12);
const WOOD_D = C(PALETTE.woodDark);
const STONE = C(PALETTE.stone);
const PLASTER = C(PALETTE.plaster);
const STEEL = C(PALETTE.steel);
const DARK = C(PALETTE.riderDark);
const CORAL = C(PALETTE.coral);
const MUSTARD = C(PALETTE.mustard);
const CYAN = C(PALETTE.cyan);
const MINT = C(PALETTE.pineLight);
const ORANGE = C(PALETTE.riderAccent);
const TERRA = C(PALETTE.rockCliff);
const SLATE = C(PALETTE.rockBoulder);
const TRUNK = C(PALETTE.trunk);
const VISOR = C(PALETTE.visor);
const BLADE = C(PALETTE.riderSuitShade);
const GLOW = C(PALETTE.glow);

/** Chairlift dimensions shared with the placer (world/landmarks.js). */
export const LIFT = {
  towerH: 9.6, // cable height above a tower's base
  stationH: 4.4, // cable (bull wheel) height above a station's base
  cableX: 1.7, // each cable's offset from the lift line
  chairDrop: 2.5, // seat below the cable
};

/** Non-indexed, no uv, one colour or colour(i, centroid, faceNormal) per face. */
function paint(geo, color) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  g.clearGroups();
  const pos = g.attributes.position;
  const nrm = g.attributes.normal;
  const c = new Float32Array(pos.count * 3);
  const cen = new THREE.Vector3();
  const fn = new THREE.Vector3();
  for (let f = 0; f < pos.count; f += 3) {
    let k = color;
    if (typeof color === 'function') {
      cen.set(0, 0, 0);
      fn.set(0, 0, 0);
      for (let j = 0; j < 3; j++) {
        cen.x += pos.getX(f + j) / 3; cen.y += pos.getY(f + j) / 3; cen.z += pos.getZ(f + j) / 3;
        fn.x += nrm.getX(f + j); fn.y += nrm.getY(f + j); fn.z += nrm.getZ(f + j);
      }
      k = color(f / 3, cen, fn.normalize());
    }
    for (let j = 0; j < 3; j++) c.set([k.r, k.g, k.b], (f + j) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/** Rotate (z, then x, then y) and translate a geometry in place. */
function xf(g, o = {}) {
  if (o.rz) g.rotateZ(o.rz);
  if (o.rx) g.rotateX(o.rx);
  if (o.ry) g.rotateY(o.ry);
  g.translate(o.x || 0, o.y || 0, o.z || 0);
  return g;
}
const box = (w, h, d, col, o) => paint(xf(new THREE.BoxGeometry(w, h, d), o), col);
const cyl = (r0, r1, h, seg, col, o) => paint(xf(new THREE.CylinderGeometry(r0, r1, h, seg), o), col);
const ball = (r, col, o, ws = 10, hs = 7) => paint(xf(new THREE.SphereGeometry(r, ws, hs), o), col);
const cone = (r, h, seg, col, o) => paint(xf(new THREE.ConeGeometry(r, h, seg), o), col);

const _up = new THREE.Vector3(0, 1, 0);
/** A round rod from a to b ([x, y, z] each). */
function rod(a, b, r, col, seg = 5) {
  const A = new THREE.Vector3(...a);
  const dir = new THREE.Vector3(...b).sub(A);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r, r, len, seg).translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(_up, dir.normalize()));
  g.translate(A.x, A.y, A.z);
  return paint(g, col);
}

/** A gable end: triangle (base w at y = 0, apex h) extruded `depth` along z, centred. */
function gable(w, h, depth, col, o) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(0, h);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
  return paint(xf(g, o), col);
}

/** Both faces of one triangle (thin flags). */
function tri(a, b, c, col) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...b], 3));
  g.computeVertexNormals();
  return paint(g, col);
}

/**
 * Pitched roof with its ridge along z at y0 + rise, eaves at x = +-hw (overhanging by
 * `over`), boards in roofCol under a thick rounded snow layer, a snow ridge and lips.
 */
function roof(parts, hw, y0, rise, len, over, roofCol) {
  const ang = Math.atan2(rise, hw);
  const slope = Math.hypot(hw, rise) + over;
  const cs = Math.cos(ang);
  const sn = Math.sin(ang);
  for (const sd of [-1, 1]) {
    const mx = sd * (slope / 2) * cs;
    const my = y0 + rise - (slope / 2) * sn;
    const nx = sd * sn;
    const ny = cs;
    parts.push(box(slope, 0.16, len, roofCol, { rz: -sd * ang, x: mx + nx * 0.08, y: my + ny * 0.08 }));
    parts.push(box(slope - 0.08, 0.34, len - 0.2, SNOW, { rz: -sd * ang, x: mx + nx * 0.32, y: my + ny * 0.32 }));
    // Rounded snow lip along the eave.
    const ex = sd * slope * cs + nx * 0.3;
    const ey = y0 + rise - slope * sn + ny * 0.3;
    parts.push(cyl(0.2, 0.2, len - 0.2, 8, SNOW_EDGE, { rx: Math.PI / 2, x: ex, y: ey }));
  }
  parts.push(cyl(0.26, 0.26, len - 0.2, 8, SNOW, { rx: Math.PI / 2, y: y0 + rise + 0.34 / cs }));
}

function done(parts) {
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------------------------------

/** Wooden ski hut: log walls on a stone plinth, snowy gable roof, chimney, lit windows. */
function buildHut() {
  const p = [];
  const g = [];
  const W = 6, D = 5, R = 0.21, rows = 6;
  const hw = W / 2, hd = D / 2;
  const H = 0.2 + (rows - 1) * 0.42 + R;
  p.push(box(W + 0.5, 3.6, D + 0.5, STONE, { y: -1.7 }));
  for (let i = 0; i < rows; i++) {
    const y = 0.2 + i * 0.42;
    const c = i % 2 ? WOOD_L : WOOD;
    for (const sd of [-1, 1]) {
      p.push(cyl(R, R, W + 0.6, 7, c, { rz: Math.PI / 2, y, z: sd * hd }));
      if (i < rows - 1) p.push(cyl(R, R, D + 0.6, 7, i % 2 ? WOOD : WOOD_L, { rx: Math.PI / 2, x: sd * hw, y: y + R }));
    }
  }
  const rise = 2.0;
  for (const sd of [-1, 1]) p.push(gable(W + 0.1, rise, 0.25, WOOD_D, { y: H, z: sd * hd }));
  roof(p, hw + 0.1, H, rise, D + 1.4, 0.7, WOOD_D);
  // Chimney through the right-hand slope.
  p.push(box(0.62, 2.2, 0.62, STONE, { x: 1.4, y: H + 1.5, z: -1.0 }));
  p.push(box(0.78, 0.22, 0.78, SNOW, { x: 1.4, y: H + 2.7, z: -1.0 }));
  // Front: door, two windows with snowy sills, a gable window, skis against the wall.
  const fz = hd + 0.22;
  p.push(box(1.0, 1.9, 0.14, WOOD_D, { y: 1.0, z: fz + 0.02 }));
  p.push(box(0.1, 0.1, 0.1, MUSTARD, { x: 0.32, y: 1.0, z: fz + 0.12 }));
  for (const sx of [-1.85, 1.85]) {
    p.push(box(0.95, 0.85, 0.1, WOOD_D, { x: sx, y: 1.45, z: fz }));
    g.push(box(0.7, 0.6, 0.06, GLOW, { x: sx, y: 1.45, z: fz + 0.06 }));
    p.push(box(1.05, 0.12, 0.3, SNOW, { x: sx, y: 1.02, z: fz + 0.08 }));
  }
  p.push(box(0.75, 0.7, 0.1, WOOD_D, { y: H + 0.75, z: hd + 0.14 }));
  g.push(box(0.5, 0.45, 0.06, GLOW, { y: H + 0.75, z: hd + 0.2 }));
  for (const sd of [-1, 1]) {
    p.push(box(0.1, 0.85, 0.95, WOOD_D, { x: sd * (hw + 0.22), y: 1.45 }));
    g.push(box(0.06, 0.6, 0.7, GLOW, { x: sd * (hw + 0.28), y: 1.45 }));
  }
  p.push(box(0.1, 1.75, 0.04, CORAL, { rz: 0.13, x: 2.45, y: 0.95, z: fz + 0.2 }));
  p.push(box(0.1, 1.75, 0.04, CORAL, { rz: 0.1, x: 2.62, y: 0.95, z: fz + 0.24 }));
  p.push(box(0.1, 1.7, 0.04, MUSTARD, { rz: -0.12, x: -2.6, y: 0.95, z: fz + 0.2 }));
  // A bench along the left wall, snow on the seat.
  p.push(box(0.42, 0.1, 1.7, WOOD_D, { x: -hw - 0.6, y: 0.5 }));
  p.push(box(0.44, 0.1, 1.6, SNOW, { x: -hw - 0.6, y: 0.59 }));
  for (const sz of [-0.65, 0.65]) p.push(box(0.36, 0.5, 0.1, WOOD_D, { x: -hw - 0.6, y: 0.22, z: sz }));
  return { body: done(p), glow: done(g) };
}

/** Alpine chapel: white walls, terracotta roof under snow, a front steeple. */
function buildChapel() {
  const p = [];
  const g = [];
  const W = 4.4, D = 7, H = 3.2, hw = W / 2, hd = D / 2, rise = 2.2;
  p.push(box(W + 0.6, 3.6, D + 0.6, STONE, { y: -1.7 }));
  p.push(box(W, H, D, PLASTER, { y: H / 2 }));
  p.push(box(W + 0.08, 0.4, D + 0.08, STONE, { y: 0.2 }));
  for (const sd of [-1, 1]) p.push(gable(W, rise, 0.2, PLASTER, { y: H, z: sd * (hd - 0.1) }));
  roof(p, hw + 0.1, H, rise, D + 1.0, 0.5, TERRA);
  // Steeple: tower, dark belfry, slate spire, mustard cross.
  const tz = hd + 0.5, TH = 7.2;
  p.push(box(1.8, TH, 1.8, PLASTER, { y: TH / 2, z: tz }));
  p.push(box(1.86, 0.2, 1.86, STONE, { y: TH - 2.0, z: tz }));
  p.push(box(1.84, 0.9, 0.6, DARK, { y: TH - 1.2, z: tz }));
  p.push(box(0.6, 0.9, 1.84, DARK, { y: TH - 1.2, z: tz }));
  p.push(cone(1.45, 3.4, 4, SLATE, { ry: Math.PI / 4, y: TH + 1.7, z: tz }));
  p.push(cone(1.5, 0.9, 4, SNOW, { ry: Math.PI / 4, y: TH + 0.25, z: tz }));
  p.push(box(0.12, 0.9, 0.12, MUSTARD, { y: TH + 3.85, z: tz }));
  p.push(box(0.5, 0.12, 0.12, MUSTARD, { y: TH + 3.95, z: tz }));
  // Door, a round-ish window on the tower, three tall windows per side.
  p.push(box(1.0, 1.9, 0.14, WOOD_D, { y: 1.05, z: tz + 0.92 }));
  p.push(box(0.6, 0.6, 0.08, WOOD_D, { y: 3.6, z: tz + 0.91 }));
  g.push(box(0.42, 0.42, 0.06, GLOW, { y: 3.6, z: tz + 0.95 }));
  for (const sd of [-1, 1]) {
    for (const z of [-2.1, -0.3, 1.5]) {
      p.push(box(0.08, 1.35, 0.72, WOOD_D, { x: sd * (hw + 0.02), y: 1.9, z }));
      g.push(box(0.06, 1.15, 0.52, GLOW, { x: sd * (hw + 0.05), y: 1.9, z }));
    }
  }
  return { body: done(p), glow: done(g) };
}

/** Igloo: a dome of snow blocks (per-face tone) with an entrance tunnel. */
function buildIgloo() {
  const R = 2.3;
  const blocks = (seed) => (i, c) => {
    const e = Math.asin(Math.min(1, Math.max(0, c.y / R)));
    const row = Math.floor((e / (Math.PI / 2)) * 5);
    const a = Math.atan2(c.z, c.x) + Math.PI;
    const colm = Math.floor((a / (Math.PI * 2)) * 12 + row * 0.5);
    return SNOW.clone().lerp(SHADE, 0.02 + 0.34 * hash3(seed, row, colm));
  };
  const dome = paint(new THREE.SphereGeometry(R, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2), blocks(5));
  const tunnel = paint(
    xf(new THREE.CylinderGeometry(0.9, 0.9, 1.8, 10, 1, false, 0, Math.PI), { rz: Math.PI / 2, ry: Math.PI / 2, z: 2.55 }),
    (i) => SNOW.clone().lerp(SHADE, 0.02 + 0.3 * hash3(9, i >> 1, 3)),
  );
  const door = paint(xf(new THREE.CircleGeometry(0.66, 10, 0, Math.PI), { z: 3.46 }), DARK);
  return done([dome, tunnel, door]);
}

/** Snowman with a coral scarf and a mustard beanie, ~3.2 m to the pompom. */
function buildSnowman() {
  const p = [
    ball(0.85, SNOW, { y: 0.65 }, 12, 8),
    ball(0.6, SNOW, { y: 1.75 }, 12, 8),
    ball(0.42, SNOW, { y: 2.55 }, 12, 8),
  ];
  for (const sx of [-0.14, 0.14]) p.push(ball(0.06, DARK, { x: sx, y: 2.66, z: 0.36 }, 6, 4));
  p.push(cyl(0, 0.08, 0.45, 6, ORANGE, { rx: Math.PI / 2, y: 2.55, z: 0.62 }));
  for (const [y, z] of [[1.95, 0.56], [1.7, 0.6], [1.0, 0.84]]) p.push(ball(0.06, DARK, { y, z }, 6, 4));
  p.push(paint(xf(new THREE.TorusGeometry(0.42, 0.1, 6, 14), { rx: Math.PI / 2, y: 2.2 }), CORAL));
  p.push(box(0.18, 0.55, 0.07, CORAL, { rz: 0.2, x: 0.22, y: 1.95, z: 0.47 }));
  p.push(paint(xf(new THREE.SphereGeometry(0.37, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), { y: 2.76 }), MUSTARD));
  p.push(cyl(0.385, 0.385, 0.13, 10, CYAN, { y: 2.8 }));
  p.push(ball(0.11, SNOW, { y: 3.17 }, 6, 4));
  p.push(rod([0.5, 1.9, 0], [1.25, 2.35, 0.1], 0.035, TRUNK, 4));
  p.push(rod([1.05, 2.23, 0.07], [1.2, 2.55, 0.05], 0.025, TRUNK, 4));
  p.push(rod([-0.5, 1.9, 0], [-1.2, 2.2, -0.1], 0.035, TRUNK, 4));
  p.push(rod([-1.0, 2.12, -0.07], [-1.2, 2.4, 0], 0.025, TRUNK, 4));
  return done(p);
}

/** Parked snow groomer: coral body on dark tracks, front blade, rear tiller. */
function buildSnowcat() {
  const p = [];
  const g = [];
  for (const sx of [-1.25, 1.25]) {
    p.push(box(0.9, 0.9, 4.6, SLATE, { x: sx, y: 0.55 }));
    for (const sz of [-2.3, 2.3]) p.push(cyl(0.45, 0.45, 0.9, 10, DARK, { rz: Math.PI / 2, x: sx, y: 0.55, z: sz }));
    p.push(box(0.92, 0.1, 4.3, SNOW, { x: sx, y: 1.04 }));
  }
  p.push(box(2.7, 1.0, 4.2, CORAL, { y: 1.55, z: -0.1 }));
  p.push(box(2.3, 1.5, 1.9, CORAL, { y: 2.8, z: 0.75 }));
  p.push(box(2.36, 0.7, 1.5, VISOR, { y: 3.0, z: 0.75 }));
  p.push(box(2.0, 0.7, 1.96, VISOR, { y: 3.0, z: 0.75 }));
  p.push(box(2.4, 0.25, 2.0, SNOW, { y: 3.66, z: 0.75 }));
  p.push(cyl(0.13, 0.13, 0.22, 8, MUSTARD, { x: 0.75, y: 3.88, z: 0.4 }));
  p.push(box(2.5, 0.3, 1.9, SNOW, { y: 2.18, z: -1.15 }));
  p.push(box(3.9, 1.1, 0.25, BLADE, { rx: -0.2, y: 0.75, z: 3.05 }));
  for (const sx of [-0.8, 0.8]) p.push(box(0.2, 0.2, 1.0, DARK, { x: sx, y: 1.0, z: 2.5 }));
  p.push(box(3.2, 0.55, 1.0, SLATE, { y: 0.6, z: -3.0 }));
  p.push(box(0.3, 0.3, 0.8, DARK, { y: 1.0, z: -2.45 }));
  for (const sx of [-0.75, 0.75]) g.push(box(0.32, 0.18, 0.06, GLOW, { x: sx, y: 2.25, z: 1.97 }));
  return { body: done(p), glow: done(g) };
}

/** Stone cairn with a mast and two lines of prayer flags out to poles at x = +-5. */
function buildCairn() {
  const p = [];
  let y = 0;
  for (let i = 0; i < 6; i++) {
    const r = 1.05 - i * 0.14;
    const sy = 0.45 - i * 0.03;
    const geo = xf(new THREE.IcosahedronGeometry(1, 0).scale(r, sy, r * 0.9), { ry: i * 1.3, x: (hash3(3, i, 1) - 0.5) * 0.2, y: y + sy * 0.7 });
    p.push(paint(geo, (f, c, n) => (n.y > 0.6 ? SNOW : SLATE.clone().multiplyScalar(0.85 + 0.3 * hash3(4, i, f)))));
    y += sy * 1.25;
  }
  const top = 4.3;
  p.push(rod([0, y - 0.3, 0], [0, top, 0], 0.05, WOOD_D));
  const flagCols = [CORAL, MUSTARD, CYAN, MINT, ORANGE];
  for (const sd of [-1, 1]) {
    const px = sd * 5;
    p.push(rod([px, -1.4, 0], [px, 2.8, 0], 0.06, WOOD_D));
    const at = (t) => [px * t, top - 0.1 + (2.75 - top + 0.1) * t - 0.45 * 4 * t * (1 - t), 0];
    for (let s = 0; s < 6; s++) p.push(rod(at(s / 6), at((s + 1) / 6), 0.015, DARK, 3));
    const n = 9;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const a = at(t - 0.032);
      const b = at(t + 0.032);
      const m = at(t);
      p.push(tri(a, b, [m[0], m[1] - 0.5, 0.02 * sd], flagCols[(i + (sd > 0 ? 2 : 0)) % flagCols.length]));
    }
  }
  return done(p);
}

/** Wooden lookout tower: splayed log stilts, braces, platform, railing, snowy roof, ladder. */
function buildWatchtower() {
  const p = [];
  const leg = (sx, sz, y) => {
    const t = (y + 2) / 8.4;
    return [sx * (1.6 - 0.2 * t), y, sz * (1.6 - 0.2 * t)];
  };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.push(rod(leg(sx, sz, -2), leg(sx, sz, 6.4), 0.15, WOOD, 6));
  for (const [ax, az, bx, bz] of [[-1, 1, 1, 1], [-1, -1, 1, -1], [1, -1, 1, 1], [-1, -1, -1, 1]]) {
    p.push(rod(leg(ax, az, 0.8), leg(bx, bz, 5.2), 0.07, WOOD_D, 4));
    p.push(rod(leg(bx, bz, 0.8), leg(ax, az, 5.2), 0.07, WOOD_D, 4));
  }
  p.push(box(3.8, 0.3, 3.8, WOOD_D, { y: 6.5 }));
  p.push(box(3.6, 0.12, 3.6, SNOW, { y: 6.7 }));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    p.push(rod([sx * 1.8, 6.6, sz * 1.8], [sx * 1.8, 7.6, sz * 1.8], 0.07, WOOD, 4));
    p.push(rod([sx * 1.75, 6.6, sz * 1.75], [sx * 1.6, 8.7, sz * 1.6], 0.08, WOOD, 4));
  }
  for (const y of [7.05, 7.55]) {
    for (const s of [-1.8, 1.8]) {
      p.push(box(3.7, 0.1, 0.1, WOOD, { y, z: s }));
      p.push(box(0.1, 0.1, 3.7, WOOD, { x: s, y }));
    }
  }
  p.push(box(3.72, 0.1, 0.16, SNOW, { y: 7.63, z: -1.8 }));
  p.push(cone(2.9, 1.8, 4, WOOD_D, { ry: Math.PI / 4, y: 9.55 }));
  p.push(cone(2.75, 1.65, 4, SNOW, { ry: Math.PI / 4, y: 9.75 }));
  for (const sx of [-0.35, 0.35]) p.push(rod([sx, -0.6, 2.7], [sx, 6.5, 1.95], 0.05, WOOD, 4));
  for (let y = 0; y < 6.4; y += 0.5) {
    const z = 2.7 - ((y + 0.6) / 7.1) * 0.75;
    p.push(box(0.7, 0.05, 0.06, WOOD_D, { y, z }));
  }
  return done(p);
}

/**
 * Rock arch spanning the track: a ring of craggy terracotta blocks (radius 15 m to the
 * blocks' centres, ~12 m clear underneath at the top), snow on what faces up, icicles
 * under the span. Its local x axis runs across the track.
 */
export const ARCH = { radius: 15, inner: 12, legR: 3.6 };
function buildArch() {
  const R = ARCH.radius;
  const parts = [];
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const a = (Math.PI * i) / n;
    parts.push(rockPiece(1, 40 + i, 0.42, 3.2, 2.9, 3.6, R * Math.cos(a), R * Math.sin(a), (hash3(2, i, 0) - 0.5) * 0.8, 0));
  }
  for (const sd of [-1, 1]) {
    parts.push(rockPiece(1, 60 + sd, 0.35, 4.3, 4.6, 4.6, sd * R, -3.2, 0, 0));
    parts.push(rockPiece(0, 63 + sd, 0.45, 3.0, 2.8, 3.2, sd * (R + 2.6), 0.6, 1.3, 0.15 * sd));
  }
  const rock = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  rock.computeVertexNormals();
  const painted = paint(rock, (f, c, nn) => {
    if (nn.y > 0.58) return SNOW.clone().lerp(SHADE, 0.12 * hash3(8, f, 1));
    const band = Math.floor((c.y + 20) / 2.4) % 3 === 0;
    return (band ? SLATE : TERRA).clone().multiplyScalar(0.86 + 0.24 * hash3(9, f, 2));
  });
  const p = [painted];
  for (let i = 3; i <= n - 3; i++) {
    const a = (Math.PI * i) / n;
    const r = R - 2.4;
    const len = 0.8 + 1.0 * hash3(11, i, 0);
    p.push(cyl(0.28, 0, len, 5, ICE, { x: r * Math.cos(a), y: r * Math.sin(a) - len / 2 - 0.2, z: (hash3(12, i, 0) - 0.5) * 2 }));
  }
  return done(p);
}

/** Hot-air balloon: striped envelope (coral / cream, mustard band), basket, ropes. */
function buildBalloon() {
  const prof = [[0.9, 0], [1.6, 1.2], [3.4, 3.5], [5.4, 6.2], [6.4, 8.8], [6.6, 10.6], [6.1, 12.6], [4.8, 14.4], [2.8, 15.6], [0.01, 16.1]];
  const lathe = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 16);
  const env = paint(lathe, (f, c) => {
    if (c.y > 8.2 && c.y < 10.4) return MUSTARD;
    if (c.y > 14.9) return CORAL;
    const a = Math.atan2(c.z, c.x) + Math.PI;
    return Math.floor((a / (Math.PI * 2)) * 16) % 2 ? CORAL : PLASTER;
  });
  const p = [env];
  p.push(box(1.3, 0.9, 1.3, WOOD, { y: -3.6 }));
  p.push(box(1.42, 0.14, 1.42, WOOD_D, { y: -3.12 }));
  p.push(cyl(0.25, 0.32, 0.45, 8, STEEL, { y: -1.25 }));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    p.push(rod([sx * 0.62, -3.1, sz * 0.62], [sx * 0.64, 0.15, sz * 0.64], 0.03, DARK, 3));
    p.push(rod([sx * 0.62, -3.1, sz * 0.62], [sx * 0.2, -1.3, sz * 0.2], 0.025, DARK, 3));
  }
  return done(p);
}

/** Chairlift tower: a tapered steel pole with a cross-arm carrying both cables. */
function buildLiftTower() {
  const H = LIFT.towerH;
  const p = [
    box(1.3, 1.2, 1.3, STONE, { y: -0.3 }),
    cyl(0.22, 0.34, H + 1.6, 8, STEEL, { y: (H + 1.6) / 2 - 1.2 }),
    cyl(0.27, 0.27, 0.5, 8, MUSTARD, { y: H - 1.1 }),
    box(4.3, 0.3, 0.35, STEEL, { y: H + 0.35 }),
    box(4.1, 0.1, 0.42, SNOW, { y: H + 0.55 }),
  ];
  for (const sx of [-LIFT.cableX, LIFT.cableX]) p.push(box(0.95, 0.22, 0.22, DARK, { x: sx, y: H + 0.08 }));
  for (let y = 1; y < H - 0.5; y += 0.55) p.push(box(0.4, 0.04, 0.05, DARK, { y, z: 0.32 }));
  return done(p);
}

/** Chairlift terminal: pillar, bull wheel at cable height, mustard housing, deck, hut. */
function buildLiftStation() {
  const H = LIFT.stationH;
  const p = [];
  const g = [];
  p.push(box(1.5, 1.2, 1.5, STONE, { y: -0.3 }));
  p.push(cyl(0.5, 0.6, H + 1.4, 10, STEEL, { y: (H + 1.4) / 2 - 0.6 }));
  p.push(cyl(LIFT.cableX, LIFT.cableX, 0.22, 20, DARK, { y: H }));
  p.push(box(4.4, 1.0, 2.8, MUSTARD, { y: H + 0.75, z: -0.2 }));
  p.push(box(4.3, 0.28, 2.7, SNOW, { y: H + 1.38, z: -0.2 }));
  p.push(box(5.2, 0.3, 4.0, WOOD_D, { y: 0.0, z: 0.3 }));
  p.push(box(5.0, 0.08, 3.8, SNOW, { y: 0.18, z: 0.3 }));
  // Operator's hut beside the line.
  p.push(box(2.0, 2.4, 2.0, WOOD, { x: 4.4, y: 1.0, z: -1.0 }));
  p.push(box(2.1, 4.0, 2.2, STONE, { x: 4.4, y: -2.0, z: -1.0 })); // reaches the snow on a slope
  p.push(box(2.5, 0.32, 2.5, SNOW, { x: 4.4, y: 2.38, z: -1.0 }));
  p.push(box(1.0, 0.75, 0.08, WOOD_D, { x: 4.4, y: 1.45, z: 0.02 }));
  g.push(box(0.8, 0.55, 0.06, GLOW, { x: 4.4, y: 1.45, z: 0.06 }));
  return { body: done(p), glow: done(g) };
}

/** One cable span: a thin rod from z = 0 to z = 1 (scaled to length, aimed per instance). */
function buildCable() {
  return paint(new THREE.CylinderGeometry(0.045, 0.045, 1, 5).translate(0, 0.5, 0).rotateX(Math.PI / 2), DARK);
}

/** Two-seat chair hanging from its grip at the origin, facing +z (its direction of travel). */
function buildChair() {
  const y = -LIFT.chairDrop;
  const p = [
    box(0.26, 0.26, 0.42, DARK, {}),
    rod([0, 0, 0], [0, y + 0.45, -0.25], 0.05, STEEL, 5),
    rod([-0.9, y + 0.45, -0.25], [0.9, y + 0.45, -0.25], 0.04, STEEL, 5),
    box(1.8, 0.12, 0.55, CYAN, { y, z: 0.05 }),
    box(1.8, 0.6, 0.08, CYAN, { rx: -0.15, y: y + 0.38, z: -0.27 }),
    box(1.7, 0.06, 0.45, SNOW, { y: y + 0.09, z: 0.05 }),
    rod([-0.9, y + 0.75, 0.48], [0.9, y + 0.75, 0.48], 0.03, STEEL, 4),
  ];
  for (const sx of [-0.9, 0.9]) {
    p.push(rod([sx, y + 0.45, -0.25], [sx, y, 0.1], 0.035, STEEL, 4));
    p.push(rod([sx, y + 0.45, -0.25], [sx, y + 0.75, 0.48], 0.03, STEEL, 4));
  }
  return done(p);
}

/**
 * All landmark kits: { name: { geo, mat, per, shadow } }. `mat` names a shared material
 * (materials.js), `per` is the instance block size per chunk slot.
 */
export function buildLandmarkKits() {
  const hut = buildHut();
  const chapel = buildChapel();
  const cat = buildSnowcat();
  const station = buildLiftStation();
  return {
    hut: { geo: hut.body, mat: 'tree', per: 1, shadow: true },
    hutGlow: { geo: hut.glow, mat: 'glow', per: 1, shadow: false },
    chapel: { geo: chapel.body, mat: 'tree', per: 1, shadow: true },
    chapelGlow: { geo: chapel.glow, mat: 'glow', per: 1, shadow: false },
    igloo: { geo: buildIgloo(), mat: 'tree', per: 1, shadow: true },
    snowman: { geo: buildSnowman(), mat: 'tree', per: 2, shadow: true },
    snowcat: { geo: cat.body, mat: 'tree', per: 1, shadow: true },
    snowcatGlow: { geo: cat.glow, mat: 'glow', per: 1, shadow: false },
    cairn: { geo: buildCairn(), mat: 'tree', per: 1, shadow: true },
    watchtower: { geo: buildWatchtower(), mat: 'tree', per: 1, shadow: true },
    arch: { geo: buildArch(), mat: 'rock', per: 1, shadow: true },
    balloon: { geo: buildBalloon(), mat: 'tree', per: 1, shadow: true },
    liftTower: { geo: buildLiftTower(), mat: 'tree', per: 2, shadow: true },
    liftStation: { geo: station.body, mat: 'tree', per: 2, shadow: true },
    liftGlow: { geo: station.glow, mat: 'glow', per: 2, shadow: false },
    liftCable: { geo: buildCable(), mat: 'tree', per: 6, shadow: false },
    liftChair: { geo: buildChair(), mat: 'tree', per: 14, shadow: true },
  };
}
