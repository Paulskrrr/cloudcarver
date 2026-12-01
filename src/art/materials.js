// Shared materials, created once. Every mesh in the game references one of these.
import * as THREE from 'three';
import { PALETTE } from './palette.js';

export function createMaterials() {
  const flat = (color) => new THREE.MeshLambertMaterial({ color, flatShading: true });
  return {
    terrain: new THREE.MeshLambertMaterial({ vertexColors: true }),
    tree: new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
    rock: new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
    jacket: flat(PALETTE.riderJacket),
    pants: flat(PALETTE.riderPants),
    board: flat(PALETTE.board),
    helmet: flat(PALETTE.helmet),
    goggles: flat(PALETTE.goggles),
  };
}

export function disposeMaterials(mats) {
  for (const m of Object.values(mats)) m.dispose();
}
