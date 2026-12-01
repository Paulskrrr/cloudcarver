// Prop geometry (§4): built once from primitives, merged, coloured per vertex.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from './palette.js';
import { hash3 } from '../core/rng.js';

function painted(geo, hex) {
  geo.deleteAttribute('uv');
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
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

/** A dome of "frosting": the top half of a squashed sphere. */
function frosting(radius, squash, y) {
  return new THREE.SphereGeometry(radius, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, squash, 1).translate(0, y, 0);
}

/**
 * Alpine pine, ~4.9 m tall at scale 1, base at y = 0: three stacked cones
 * (teal-sage below, mint-sage above), each tier topped with a rounded snow lip,
 * and a thick rounded snow cap on top.
 */
export function buildTreeGeometry() {
  const parts = [
    // Open-ended: the cone bases are never visible. ~170 triangles per tree.
    painted(new THREE.CylinderGeometry(0.2, 0.28, 1.1, 7, 1, true).translate(0, 0.55, 0), PALETTE.trunk),
    painted(new THREE.ConeGeometry(1.6, 2.2, 9, 1, true).translate(0, 1.9, 0), PALETTE.pineDark),
    painted(frosting(0.78, 0.38, 2.55), PALETTE.snowLit),
    painted(new THREE.ConeGeometry(1.2, 1.9, 9, 1, true).translate(0, 3.0, 0), PALETTE.pineLight),
    painted(frosting(0.55, 0.4, 3.55), PALETTE.snowLit),
    painted(new THREE.ConeGeometry(0.78, 1.45, 9, 1, true).translate(0, 3.95, 0), PALETTE.pineLight),
    painted(new THREE.SphereGeometry(0.42, 8, 4).scale(1, 0.75, 1).translate(0, 4.55, 0), PALETTE.snowLit),
  ];
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose(); // temporary part geometries (keep their smooth normals)
  return merged;
}

/** Chunky faceted boulder, unit size, centred on the origin (flat-shaded material). */
export function buildRockGeometry() {
  const geo = new THREE.DodecahedronGeometry(1, 0);
  // Jitter by position so shared corners move together and faces stay closed.
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = 0.85 + 0.28 * hash3(7, Math.round(x * 1000), Math.round(y * 1000) * 31 + Math.round(z * 1000));
    pos.setXYZ(i, x * k, y * k, z * k);
  }
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  return geo;
}
