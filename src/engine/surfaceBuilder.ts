import * as THREE from 'three';
import { Atom } from '../types/molecular';
import {
  CHAIN_PALETTE,
  getElementRadius,
  hydrophobicityToColor,
  NEGATIVE_RESIDUES,
  POSITIVE_RESIDUES,
} from './constants';

/**
 * Generates a smooth, authentic macromolecular Solvent-Excluded / Gaussian Surface
 * using a fast 3D Surface Nets isosurface extractor over an analytical Gaussian density field.
 * Supports electrostatic potential, chain, and hydrophobicity vertex coloring.
 */
export function buildGaussianSurfaceGeometry(
  atoms: Atom[],
  colorMode: 'electrostatic' | 'chain' | 'hydrophobicity',
  chains: string[],
  gridResolution = 28
): THREE.BufferGeometry | null {
  if (atoms.length === 0) return null;

  // Compute bounding box
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i];
    if (a.x < minX) minX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.z < minZ) minZ = a.z;
    if (a.x > maxX) maxX = a.x;
    if (a.y > maxY) maxY = a.y;
    if (a.z > maxZ) maxZ = a.z;
  }

  const pad = 4.2;
  minX -= pad;
  minY -= pad;
  minZ -= pad;
  maxX += pad;
  maxY += pad;
  maxZ += pad;

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const spanZ = maxZ - minZ;
  const maxSpan = Math.max(spanX, spanY, spanZ, 1);

  const step = maxSpan / gridResolution;
  const nx = Math.max(8, Math.min(36, Math.ceil(spanX / step) + 1));
  const ny = Math.max(8, Math.min(36, Math.ceil(spanY / step) + 1));
  const nz = Math.max(8, Math.min(36, Math.ceil(spanZ / step) + 1));

  const total = nx * ny * nz;
  const field = new Float32Array(total);
  const idx = (x: number, y: number, z: number) => (z * ny + y) * nx + x;

  // Splat smooth Gaussian density kernels for every atom
  const probeBonus = 1.05;
  const blobby = 1.45;
  for (let aIdx = 0; aIdx < atoms.length; aIdx++) {
    const a = atoms[aIdx];
    const r = getElementRadius(a.element) + probeBonus;
    const cutoff = r * 1.95;
    const invTwoSigmaSq = blobby / (r * r);

    const gx0 = Math.max(0, Math.floor((a.x - cutoff - minX) / step));
    const gx1 = Math.min(nx - 1, Math.ceil((a.x + cutoff - minX) / step));
    const gy0 = Math.max(0, Math.floor((a.y - cutoff - minY) / step));
    const gy1 = Math.min(ny - 1, Math.ceil((a.y + cutoff - minY) / step));
    const gz0 = Math.max(0, Math.floor((a.z - cutoff - minZ) / step));
    const gz1 = Math.min(nz - 1, Math.ceil((a.z + cutoff - minZ) / step));

    for (let z = gz0; z <= gz1; z++) {
      const wz = minZ + z * step;
      const dz2 = (wz - a.z) * (wz - a.z);
      for (let y = gy0; y <= gy1; y++) {
        const wy = minY + y * step;
        const dy2 = (wy - a.y) * (wy - a.y);
        for (let x = gx0; x <= gx1; x++) {
          const wx = minX + x * step;
          const d2 = (wx - a.x) * (wx - a.x) + dy2 + dz2;
          if (d2 < cutoff * cutoff) {
            field[idx(x, y, z)] += Math.exp(-d2 * invTwoSigmaSq);
          }
        }
      }
    }
  }

  const iso = 0.55;
  const vertIndex = new Int32Array(total).fill(-1);
  const positions: number[] = [];
  const normals: number[] = [];

  // Cube corner offsets
  const cubeCorners: Array<[number, number, number]> = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const cubeEdges: Array<[number, number]> = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  // Step 1: Place one vertex per active sign-changing voxel cell (average of edge crossings)
  for (let z = 0; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        let mask = 0;
        const vals = new Float32Array(8);
        for (let c = 0; c < 8; c++) {
          const [dx, dy, dz] = cubeCorners[c];
          const v = field[idx(x + dx, y + dy, z + dz)] - iso;
          vals[c] = v;
          if (v > 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;

        let vx = 0;
        let vy = 0;
        let vz = 0;
        let crossings = 0;

        for (let e = 0; e < 12; e++) {
          const [c0, c1] = cubeEdges[e];
          const v0 = vals[c0];
          const v1 = vals[c1];
          if ((v0 > 0) === (v1 > 0)) continue;
          const t = v0 / (v0 - v1);
          const p0 = cubeCorners[c0];
          const p1 = cubeCorners[c1];
          vx += p0[0] + (p1[0] - p0[0]) * t;
          vy += p0[1] + (p1[1] - p0[1]) * t;
          vz += p0[2] + (p1[2] - p0[2]) * t;
          crossings++;
        }

        if (crossings === 0) continue;
        const wx = minX + (x + vx / crossings) * step;
        const wy = minY + (y + vy / crossings) * step;
        const wz = minZ + (z + vz / crossings) * step;

        const vId = positions.length / 3;
        vertIndex[idx(x, y, z)] = vId;
        positions.push(wx, wy, wz);

        // Compute smooth outward normal via central difference of density field
        const xm = Math.max(0, x - 1);
        const xp = Math.min(nx - 1, x + 1);
        const ym = Math.max(0, y - 1);
        const yp = Math.min(ny - 1, y + 1);
        const zm = Math.max(0, z - 1);
        const zp = Math.min(nz - 1, z + 1);

        let gx = -(field[idx(xp, y, z)] - field[idx(xm, y, z)]);
        let gy = -(field[idx(x, yp, z)] - field[idx(x, ym, z)]);
        let gz = -(field[idx(x, y, zp)] - field[idx(x, y, zm)]);
        const gl = Math.hypot(gx, gy, gz) || 1;
        normals.push(gx / gl, gy / gl, gz / gl);
      }
    }
  }

  // Step 2: Emit quads across sign-changing interior grid edges
  const indices: number[] = [];
  const pushQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) {
      indices.push(a, c, b, a, d, c);
    } else {
      indices.push(a, b, c, a, c, d);
    }
  };

  for (let z = 1; z < nz - 1; z++) {
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const v0 = field[idx(x, y, z)] > iso;

        // X edge (x,y,z) -> (x+1,y,z)
        if (x < nx - 1) {
          const vX = field[idx(x + 1, y, z)] > iso;
          if (v0 !== vX) {
            pushQuad(
              vertIndex[idx(x, y - 1, z - 1)],
              vertIndex[idx(x, y, z - 1)],
              vertIndex[idx(x, y, z)],
              vertIndex[idx(x, y - 1, z)],
              !v0
            );
          }
        }
        // Y edge
        if (y < ny - 1) {
          const vY = field[idx(x, y + 1, z)] > iso;
          if (v0 !== vY) {
            pushQuad(
              vertIndex[idx(x - 1, y, z - 1)],
              vertIndex[idx(x - 1, y, z)],
              vertIndex[idx(x, y, z)],
              vertIndex[idx(x, y, z - 1)],
              !v0
            );
          }
        }
        // Z edge
        if (z < nz - 1) {
          const vZ = field[idx(x, y, z + 1)] > iso;
          if (v0 !== vZ) {
            pushQuad(
              vertIndex[idx(x - 1, y - 1, z)],
              vertIndex[idx(x, y - 1, z)],
              vertIndex[idx(x, y, z)],
              vertIndex[idx(x - 1, y, z)],
              !v0
            );
          }
        }
      }
    }
  }

  if (positions.length === 0 || indices.length === 0) return null;

  // Step 3: Per-vertex electrostatic / chain / hydrophobicity coloring
  const vertCount = positions.length / 3;
  const colors = new Float32Array(vertCount * 3);
  const tmpColor = new THREE.Color();

  // Sample subset of atoms (or all if <= 600) for fast vertex potential projection
  const stride = Math.max(1, Math.floor(atoms.length / 450));

  for (let v = 0; v < vertCount; v++) {
    const vx = positions[v * 3];
    const vy = positions[v * 3 + 1];
    const vz = positions[v * 3 + 2];

    if (colorMode === 'electrostatic') {
      let potential = 0;
      for (let i = 0; i < atoms.length; i += stride) {
        const a = atoms[i];
        const dx = vx - a.x;
        const dy = vy - a.y;
        const dz = vz - a.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > 64) continue;
        let q = a.charge;
        if (q === 0) {
          if (POSITIVE_RESIDUES.has(a.resName)) q = 0.45;
          else if (NEGATIVE_RESIDUES.has(a.resName)) q = -0.45;
          else if (a.element === 'O') q = -0.22;
          else if (a.element === 'N') q = 0.22;
        }
        potential += q / (Math.sqrt(d2) + 1.2);
      }
      const clamped = Math.max(-1, Math.min(1, potential * 1.4));
      if (clamped >= 0) {
        tmpColor.setRGB(1 - clamped * 0.78, 1 - clamped * 0.55, 1);
      } else {
        const neg = -clamped;
        tmpColor.setRGB(1, 1 - neg * 0.72, 1 - neg * 0.72);
      }
    } else {
      let nearestAtom = atoms[0];
      let bestD2 = Infinity;
      for (let i = 0; i < atoms.length; i += stride) {
        const a = atoms[i];
        const d2 = (vx - a.x) ** 2 + (vy - a.y) ** 2 + (vz - a.z) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          nearestAtom = a;
        }
      }
      if (colorMode === 'hydrophobicity') {
        tmpColor.set(hydrophobicityToColor(nearestAtom.resName));
      } else {
        const ci = Math.max(0, chains.indexOf(nearestAtom.chain));
        tmpColor.set(CHAIN_PALETTE[ci % CHAIN_PALETTE.length]);
      }
    }

    colors[v * 3] = tmpColor.r;
    colors[v * 3 + 1] = tmpColor.g;
    colors[v * 3 + 2] = tmpColor.b;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}
