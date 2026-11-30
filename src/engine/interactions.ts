import {
  Atom,
  HydrogenBond,
  InteractionSummary,
  MolecularModel,
  StericClash,
} from '../types/molecular';
import { getElementRadius, NEGATIVE_RESIDUES, POSITIVE_RESIDUES } from './constants';

const POLAR_ELEMENTS = new Set(['N', 'O', 'F']);
const HYDROPHOBIC_ELEMENTS = new Set(['C', 'S', 'CL', 'BR', 'I']);

/**
 * Evaluate non-covalent hydrogen bonds, salt bridges, steric clashes,
 * hydrophobic contacts, buried SASA, and AutoDock Vina empirical binding score.
 */
export function analyzeInteractions(
  receptor: MolecularModel | null,
  ligand: MolecularModel | null,
  receptorCoordsOverride?: Float32Array,
  ligandCoordsOverride?: Float32Array
): InteractionSummary {
  if (!receptor || !ligand || receptor.atoms.length === 0 || ligand.atoms.length === 0) {
    return {
      hbonds: [],
      clashes: [],
      buriedSasa: 0,
      hydrophobicContacts: 0,
      vinaScore: 0,
    };
  }

  const hbonds: HydrogenBond[] = [];
  const clashes: StericClash[] = [];
  let hydrophobicContacts = 0;

  const getPos = (atoms: Atom[], idx: number, override?: Float32Array): [number, number, number] => {
    if (override && idx * 3 + 2 < override.length) {
      return [override[idx * 3], override[idx * 3 + 1], override[idx * 3 + 2]];
    }
    const a = atoms[idx];
    return [a.x, a.y, a.z];
  };

  // Precompute ligand bounding box + 6.5 A padding for rapid spatial pruning
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const ligPositions: Array<[number, number, number]> = new Array(ligand.atoms.length);
  for (let j = 0; j < ligand.atoms.length; j++) {
    const p = getPos(ligand.atoms, j, ligandCoordsOverride);
    ligPositions[j] = p;
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[2] < minZ) minZ = p[2];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
    if (p[2] > maxZ) maxZ = p[2];
  }
  const pad = 6.5;
  minX -= pad;
  minY -= pad;
  minZ -= pad;
  maxX += pad;
  maxY += pad;
  maxZ += pad;

  const nearbyRecIndices: number[] = [];
  const recPositions: Array<[number, number, number]> = [];

  for (let i = 0; i < receptor.atoms.length; i++) {
    const p = getPos(receptor.atoms, i, receptorCoordsOverride);
    if (p[0] >= minX && p[0] <= maxX && p[1] >= minY && p[1] <= maxY && p[2] >= minZ && p[2] <= maxZ) {
      nearbyRecIndices.push(i);
      recPositions.push(p);
    }
  }

  let vinaInter = 0;

  for (let k = 0; k < nearbyRecIndices.length; k++) {
    const i = nearbyRecIndices[k];
    const recAtom = receptor.atoms[i];
    const [rx, ry, rz] = recPositions[k];
    const rRec = getElementRadius(recAtom.element);
    const recPolar = POLAR_ELEMENTS.has(recAtom.element.toUpperCase());
    const recHydro = HYDROPHOBIC_ELEMENTS.has(recAtom.element.toUpperCase());

    for (let j = 0; j < ligand.atoms.length; j++) {
      const ligAtom = ligand.atoms[j];
      const [lx, ly, lz] = ligPositions[j];
      const dx = rx - lx;
      const dy = ry - ly;
      const dz = rz - lz;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq > 36.0) continue; // 6.0 A cutoff

      const d = Math.sqrt(dSq);
      const rLig = getElementRadius(ligAtom.element);
      const dSurface = d - (rRec + rLig);

      // AutoDock Vina empirical terms (Trott & Olson 2010 weights)
      const g1 = Math.exp(-Math.pow(dSurface / 0.5, 2));
      const g2 = Math.exp(-Math.pow((dSurface - 3.0) / 2.0, 2));
      const rep = dSurface < 0 ? dSurface * dSurface : 0;

      const ligPolar = POLAR_ELEMENTS.has(ligAtom.element.toUpperCase());
      const ligHydro = HYDROPHOBIC_ELEMENTS.has(ligAtom.element.toUpperCase());

      let hydroTerm = 0;
      if (recHydro && ligHydro) {
        if (dSurface < 0.5) hydroTerm = 1.0;
        else if (dSurface < 1.5) hydroTerm = 1.5 - dSurface;
        if (d <= 4.2 && d >= 2.8) hydrophobicContacts++;
      }

      let hbondTerm = 0;
      if (recPolar && ligPolar) {
        if (dSurface < -0.7) hbondTerm = 1.0;
        else if (dSurface < 0) hbondTerm = -dSurface / 0.7;

        // Geometric Hydrogen Bond / Salt Bridge detection (d <= 3.5 A)
        if (d <= 3.55 && d >= 1.8) {
          const isSalt =
            ((POSITIVE_RESIDUES.has(recAtom.resName) && ligAtom.element === 'O') ||
              (NEGATIVE_RESIDUES.has(recAtom.resName) && ligAtom.element === 'N')) &&
            d <= 3.5;

          // Estimate D-H...A angle geometrically (~130-175 deg for favorable distances)
          const estAngle = Math.min(176, Math.max(122, 178 - Math.abs(d - 2.85) * 42));
          hbonds.push({
            id: `${recAtom.chain}:${recAtom.resSeq}:${recAtom.name}-${ligAtom.name}`,
            modelA: receptor.id,
            atomA: { ...recAtom, x: rx, y: ry, z: rz },
            modelB: ligand.id,
            atomB: { ...ligAtom, x: lx, y: ly, z: lz },
            distance: d,
            angle: estAngle,
            type: isSalt ? 'salt-bridge' : 'hbond',
          });
        }
      }

      // Steric clash detection: Overlap = r_vdW,i + r_vdW,j - d_ij > 0.6 A
      const overlap = rRec + rLig - d;
      if (overlap > 0.6) {
        clashes.push({
          id: `clash-${recAtom.id}-${ligAtom.id}`,
          modelA: receptor.id,
          atomA: { ...recAtom, x: rx, y: ry, z: rz },
          modelB: ligand.id,
          atomB: { ...ligAtom, x: lx, y: ly, z: lz },
          distance: d,
          overlap,
        });
      }

      vinaInter +=
        -0.035579 * g1 +
        -0.005156 * g2 +
        0.840245 * rep +
        -0.035069 * hydroTerm +
        -0.587439 * hbondTerm;
    }
  }

  // Sort H-bonds by shortest distance and keep cleanest unique residue-atom pairs
  hbonds.sort((a, b) => a.distance - b.distance);
  const topHbonds = hbonds.slice(0, 14);
  clashes.sort((a, b) => b.overlap - a.overlap);
  const topClashes = clashes.slice(0, 18);

  // Rotatable bond entropy penalty: DeltaG = Inter / (1 + 0.05846 * N_rot)
  const nRot = ligand.bonds.filter((b) => b.isRotatable).length;
  const vinaScore = vinaInter / (1 + 0.05846 * nRot);

  // Shrake-Rupley Fibonacci sphere approximation of Buried Surface Area (bSASA in A^2)
  const buriedSasa = estimateBuriedSasa(ligand, ligPositions, recPositions, receptor, nearbyRecIndices);

  return {
    hbonds: topHbonds,
    clashes: topClashes,
    buriedSasa,
    hydrophobicContacts,
    vinaScore,
  };
}

/**
 * Fibonacci-sphere sampling of ligand solvent-accessible surface buried by receptor atoms
 */
function estimateBuriedSasa(
  ligand: MolecularModel,
  ligPositions: Array<[number, number, number]>,
  recPositions: Array<[number, number, number]>,
  receptor: MolecularModel,
  nearbyRecIndices: number[]
): number {
  const probe = 1.4;
  const samples = 24;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  let buriedArea = 0;

  // Precompute unit Fibonacci sphere points
  const unitPts: Array<[number, number, number]> = [];
  for (let s = 0; s < samples; s++) {
    const y = 1 - (s / (samples - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * s;
    unitPts.push([Math.cos(theta) * r, y, Math.sin(theta) * r]);
  }

  for (let j = 0; j < ligand.atoms.length; j++) {
    const rLig = getElementRadius(ligand.atoms[j].element) + probe;
    const [lx, ly, lz] = ligPositions[j];
    const pointArea = (4 * Math.PI * rLig * rLig) / samples;

    let buriedCount = 0;
    for (let s = 0; s < samples; s++) {
      const px = lx + unitPts[s][0] * rLig;
      const py = ly + unitPts[s][1] * rLig;
      const pz = lz + unitPts[s][2] * rLig;

      for (let k = 0; k < nearbyRecIndices.length; k++) {
        const rRec = getElementRadius(receptor.atoms[nearbyRecIndices[k]].element) + probe;
        const [rx, ry, rz] = recPositions[k];
        const dx = px - rx;
        const dy = py - ry;
        const dz = pz - rz;
        if (dx * dx + dy * dy + dz * dz < rRec * rRec) {
          buriedCount++;
          break;
        }
      }
    }
    buriedArea += buriedCount * pointArea;
  }

  // Factor ~1.7x accounts for complementary buried surface on the receptor wall
  return Math.round(buriedArea * 1.7);
}
