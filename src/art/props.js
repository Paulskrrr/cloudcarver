// Prop geometry: built once from primitives, merged, coloured per vertex.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from './palette.js';
import { hash3 } from '../core/rng.js';

function painted(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  g.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Stylised conifer, ~4.7 m tall at scale 1, base at y = 0. */
export function buildTreeGeometry() {
  const parts = [
    painted(new THREE.CylinderGeometry(0.16, 0.24, 1.2, 6).translate(0, 0.6, 0), PALETTE.trunk),
    painted(new THREE.ConeGeometry(1.55, 2.4, 7).translate(0, 2.0, 0), PALETTE.pineDark),
    painted(new THREE.ConeGeometry(1.15, 2.0, 7).translate(0, 3.1, 0), PALETTE.pineLight),
    painted(new THREE.ConeGeometry(0.7, 1.5, 7).translate(0, 4.0, 0), PALETTE.pineLight),
    painted(new THREE.ConeGeometry(0.36, 0.6, 7).translate(0, 4.5, 0), PALETTE.snowCap),
  ];
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose(); // temporary part geometries
  return merged;
}

/** Faceted boulder, unit size, centred on the origin. */
export function buildRockGeometry() {
  const geo = new THREE.IcosahedronGeometry(1, 0);
  // Jitter by position so shared corners move together and faces stay closed.
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = 0.78 + 0.4 * hash3(7, Math.round(x * 1000), Math.round(y * 1000) * 31 + Math.round(z * 1000));
    pos.setXYZ(i, x * k, y * k, z * k);
  }
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  return geo;
}
