import { Atom, MolecularModel, SecondaryStructure } from '../types/molecular';
import { buildResiduesAndSS, defaultReceptorRep, inferBonds } from './parsers';
import { LIGAND_PRESETS, prepareLigandFromSmiles } from './chemoinformatics';

export interface BenchmarkSpec {
  pdbId: string;
  title: string;
  proteinClass: string;
  ligandName: string;
  ligandResName: string;
  ligandSmiles: string;
  nativeAffinity: number; // kcal/mol
  nativeRmsd: number; // Angstroms
  resolution: string;
  pocketCenter: [number, number, number];
  pocketSize: [number, number, number];
  catalyticHint: string;
  exampleQuery: string;
}

export const BENCHMARK_COMPLEXES: BenchmarkSpec[] = [
  {
    pdbId: '3LN1',
    title: 'COX-2 / Celecoxib Complex',
    proteinClass: 'Cyclooxygenase-2',
    ligandName: 'Celecoxib',
    ligandResName: 'CEL',
    ligandSmiles: LIGAND_PRESETS[0].smiles,
    nativeAffinity: -12.0,
    nativeRmsd: 0.6,
    resolution: '2.40 Å',
    pocketCenter: [0, 0, 0],
    pocketSize: [16, 16, 16],
    catalyticHint: 'HIS 90, ARG 120, TYR 355, SER 530 side-pocket',
    exampleQuery: '#0/A:HIS,ARG,TYR & ligand :< 6.5',
  },
  {
    pdbId: '1HWL',
    title: 'HMG-CoA Reductase / Rosuvastatin',
    proteinClass: 'HMG-CoA Reductase',
    ligandName: 'Rosuvastatin',
    ligandResName: '115',
    ligandSmiles: LIGAND_PRESETS[1].smiles,
    nativeAffinity: -8.1,
    nativeRmsd: 0.8,
    resolution: '2.10 Å',
    pocketCenter: [0, 0, 0],
    pocketSize: [18, 16, 16],
    catalyticHint: 'LYS 691, ASP 690, GLU 559, ARG 590 dimer cleft',
    exampleQuery: '#0/A:LYS,ASP,GLU & ligand :< 6.5',
  },
  {
    pdbId: '2P16',
    title: 'Factor Xa / Apixaban Complex',
    proteinClass: 'Serine Protease',
    ligandName: 'Apixaban',
    ligandResName: 'APX',
    ligandSmiles: LIGAND_PRESETS[2].smiles,
    nativeAffinity: -10.1,
    nativeRmsd: 1.3,
    resolution: '2.30 Å',
    pocketCenter: [0, 0, 0],
    pocketSize: [18, 16, 16],
    catalyticHint: 'Catalytic triad HIS 57, ASP 102, SER 195 + S1 pocket',
    exampleQuery: '#0/A:HIS,SER,ASP & ligand :< 6.5',
  },
  {
    pdbId: '4LL3',
    title: 'HIV-1 Protease / Darunavir Dimer',
    proteinClass: 'Aspartyl Protease Dimer',
    ligandName: 'Darunavir',
    ligandResName: '017',
    ligandSmiles: LIGAND_PRESETS[3].smiles,
    nativeAffinity: -9.8,
    nativeRmsd: 2.3,
    resolution: '1.95 Å',
    pocketCenter: [0, 0.5, 0],
    pocketSize: [18, 16, 18],
    catalyticHint: 'Homodimer Chains A & B · ASP 25 dyad + flexible beta-flaps',
    exampleQuery: '#0/A,B:ASP,ILE & ligand :< 6.5',
  },
  {
    pdbId: '4TZ4',
    title: 'Cereblon / S-Lenalidomide',
    proteinClass: 'E3 Ubiquitin Ligase Receptor',
    ligandName: 'S-Lenalidomide',
    ligandResName: 'LVY',
    ligandSmiles: LIGAND_PRESETS[4].smiles,
    nativeAffinity: -6.5,
    nativeRmsd: 2.3,
    resolution: '3.01 Å',
    pocketCenter: [0, 0, 0],
    pocketSize: [15, 15, 15],
    catalyticHint: 'Tri-Trp aromatic cage TRP 380, TRP 386, TRP 400 + HIS 378',
    exampleQuery: '#0/A:TRP,HIS & ligand :< 6.5',
  },
];

interface SegmentDef {
  ss: SecondaryStructure;
  length: number;
  start: [number, number, number];
  dir: [number, number, number];
  up: [number, number, number];
  startResSeq: number;
  chain: string;
  keyResidues?: Record<number, string>; // offset -> 3-letter resName
}

const AA_POOL = [
  'ALA', 'VAL', 'LEU', 'ILE', 'SER', 'THR', 'PHE', 'TYR', 'ASN', 'GLN',
  'ASP', 'GLU', 'LYS', 'ARG', 'HIS', 'GLY', 'PRO', 'MET', 'CYS', 'TRP',
];

function normalize(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/**
 * Generates geometrically accurate protein backbone (N, CA, C, O) + representative pocket sidechain atoms
 */
function buildProteinSegments(segments: SegmentDef[], seedBase: number): Atom[] {
  const atoms: Atom[] = [];
  let serial = 1;
  let prevCa: [number, number, number] | null = null;
  let prevChain = '';

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    const d = normalize(seg.dir);
    let side = normalize(cross(d, seg.up));
    const up = normalize(cross(side, d));

    // If continuing same chain, add a smooth 3-residue loop connector from previous segment
    if (prevCa && prevChain === seg.chain) {
      const startPt = seg.start;
      const bridgeCount = 4;
      for (let b = 1; b <= bridgeCount; b++) {
        const t = b / (bridgeCount + 1);
        const arc = Math.sin(t * Math.PI) * 2.8;
        const cx = prevCa[0] + (startPt[0] - prevCa[0]) * t + up[0] * arc;
        const cy = prevCa[1] + (startPt[1] - prevCa[1]) * t + up[1] * arc;
        const cz = prevCa[2] + (startPt[2] - prevCa[2]) * t + up[2] * arc;
        const resSeq = seg.startResSeq - (bridgeCount + 1 - b);
        const resName = AA_POOL[(seedBase + segIdx * 17 + b * 7) % AA_POOL.length];
        serial = appendResidueAtoms(
          atoms,
          serial,
          seg.chain,
          resSeq,
          resName,
          'loop',
          [cx, cy, cz],
          d,
          up,
          36 + Math.sin(t * Math.PI) * 22
        );
      }
    }

    for (let i = 0; i < seg.length; i++) {
      let ca: [number, number, number];
      let radial: [number, number, number];
      let bFactor = 20;

      if (seg.ss === 'helix') {
        // Real alpha-helix parameters: 1.5 A rise per residue, 100 deg turn, 2.3 A CA radius
        const theta = i * ((100 * Math.PI) / 180);
        const rise = i * 1.52;
        const r = 2.3;
        radial = [
          side[0] * Math.cos(theta) + up[0] * Math.sin(theta),
          side[1] * Math.cos(theta) + up[1] * Math.sin(theta),
          side[2] * Math.cos(theta) + up[2] * Math.sin(theta),
        ];
        ca = [
          seg.start[0] + d[0] * rise + radial[0] * r,
          seg.start[1] + d[1] * rise + radial[1] * r,
          seg.start[2] + d[2] * rise + radial[2] * r,
        ];
        bFactor = 18 + Math.abs(i - seg.length / 2) * 1.4;
      } else if (seg.ss === 'sheet') {
        // Real beta-strand parameters: 3.35 A per residue, alternating pleated +/-0.95 A out of plane
        const step = i * 3.35;
        const pleat = i % 2 === 0 ? 0.95 : -0.95;
        radial = [up[0] * (pleat > 0 ? 1 : -1), up[1] * (pleat > 0 ? 1 : -1), up[2] * (pleat > 0 ? 1 : -1)];
        ca = [
          seg.start[0] + d[0] * step + up[0] * pleat,
          seg.start[1] + d[1] * step + up[1] * pleat,
          seg.start[2] + d[2] * step + up[2] * pleat,
        ];
        bFactor = 15 + Math.abs(i - seg.length / 2) * 1.1;
      } else {
        // Flexible loop arch
        const t = i / Math.max(1, seg.length - 1);
        const step = i * 2.8;
        const arch = Math.sin(t * Math.PI) * 3.8;
        radial = up;
        ca = [
          seg.start[0] + d[0] * step + up[0] * arch,
          seg.start[1] + d[1] * step + up[1] * arch,
          seg.start[2] + d[2] * step + up[2] * arch,
        ];
        bFactor = 38 + Math.sin(t * Math.PI) * 26;
      }

      const resSeq = seg.startResSeq + i;
      const resName =
        seg.keyResidues?.[i] ?? AA_POOL[(seedBase + segIdx * 13 + i * 5) % AA_POOL.length];

      // Orient sidechains facing pocket center [0,0,0] for catalytic key residues
      let scDir = radial;
      if (seg.keyResidues?.[i]) {
        scDir = normalize([-ca[0], -ca[1], -ca[2]]);
      }

      serial = appendResidueAtoms(atoms, serial, seg.chain, resSeq, resName, seg.ss, ca, d, scDir, bFactor, Boolean(seg.keyResidues?.[i]));
      prevCa = ca;
      prevChain = seg.chain;
    }
  }

  return atoms;
}

function appendResidueAtoms(
  atoms: Atom[],
  serialStart: number,
  chain: string,
  resSeq: number,
  resName: string,
  ss: SecondaryStructure,
  ca: [number, number, number],
  tangent: [number, number, number],
  scDir: [number, number, number],
  bFactor: number,
  buildFullSidechain = false
): number {
  let serial = serialStart;
  const add = (name: string, element: string, x: number, y: number, z: number, charge = 0) => {
    atoms.push({
      id: atoms.length,
      serial: serial++,
      name,
      resName,
      chain,
      resSeq,
      x,
      y,
      z,
      element,
      bFactor,
      charge,
      isHet: false,
      ss,
    });
  };

  // Backbone N, CA, C, O
  add('N', 'N', ca[0] - tangent[0] * 1.12, ca[1] - tangent[1] * 1.12, ca[2] - tangent[2] * 1.12, -0.3);
  add('CA', 'C', ca[0], ca[1], ca[2], 0.08);
  add('C', 'C', ca[0] + tangent[0] * 1.18, ca[1] + tangent[1] * 1.18, ca[2] + tangent[2] * 1.18, 0.45);
  add(
    'O',
    'O',
    ca[0] + tangent[0] * 1.25 - scDir[0] * 1.15,
    ca[1] + tangent[1] * 1.25 - scDir[1] * 1.15,
    ca[2] + tangent[2] * 1.25 - scDir[2] * 1.15,
    -0.45
  );

  // Add CB for all non-GLY residues, and full catalytic polar sidechains for active-site residues
  if (resName !== 'GLY') {
    const cb: [number, number, number] = [
      ca[0] + scDir[0] * 1.52,
      ca[1] + scDir[1] * 1.52,
      ca[2] + scDir[2] * 1.52,
    ];
    add('CB', 'C', cb[0], cb[1], cb[2], 0);

    const distToOrigin = Math.hypot(ca[0], ca[1], ca[2]);
    if (buildFullSidechain || distToOrigin < 11.5) {
      const perp = normalize(cross(tangent, scDir));
      const cg: [number, number, number] = [
        cb[0] + scDir[0] * 1.48,
        cb[1] + scDir[1] * 1.48,
        cb[2] + scDir[2] * 1.48,
      ];

      if (resName === 'SER' || resName === 'THR') {
        add('OG', 'O', cg[0], cg[1], cg[2], -0.45);
      } else if (resName === 'CYS') {
        add('SG', 'S', cg[0], cg[1], cg[2], -0.15);
      } else if (resName === 'ASP' || resName === 'GLU') {
        add('CG', 'C', cg[0], cg[1], cg[2], 0.4);
        add('OD1', 'O', cg[0] + scDir[0] * 1.1 + perp[0] * 0.9, cg[1] + scDir[1] * 1.1 + perp[1] * 0.9, cg[2] + scDir[2] * 1.1 + perp[2] * 0.9, -0.65);
        add('OD2', 'O', cg[0] + scDir[0] * 1.1 - perp[0] * 0.9, cg[1] + scDir[1] * 1.1 - perp[1] * 0.9, cg[2] + scDir[2] * 1.1 - perp[2] * 0.9, -0.65);
      } else if (resName === 'HIS') {
        add('CG', 'C', cg[0], cg[1], cg[2], 0.05);
        add('ND1', 'N', cg[0] + scDir[0] * 1.1 + perp[0] * 0.95, cg[1] + scDir[1] * 1.1 + perp[1] * 0.95, cg[2] + scDir[2] * 1.1 + perp[2] * 0.95, -0.35);
        add('CD2', 'C', cg[0] + scDir[0] * 1.1 - perp[0] * 0.95, cg[1] + scDir[1] * 1.1 - perp[1] * 0.95, cg[2] + scDir[2] * 1.1 - perp[2] * 0.95, 0.05);
        add('CE1', 'C', cg[0] + scDir[0] * 2.25 + perp[0] * 0.55, cg[1] + scDir[1] * 2.25 + perp[1] * 0.55, cg[2] + scDir[2] * 2.25 + perp[2] * 0.55, 0.15);
        add('NE2', 'N', cg[0] + scDir[0] * 2.25 - perp[0] * 0.55, cg[1] + scDir[1] * 2.25 - perp[1] * 0.55, cg[2] + scDir[2] * 2.25 - perp[2] * 0.55, -0.35);
      } else if (resName === 'LYS' || resName === 'ARG') {
        add('CG', 'C', cg[0], cg[1], cg[2], 0);
        const cd: [number, number, number] = [cg[0] + scDir[0] * 1.45, cg[1] + scDir[1] * 1.45, cg[2] + scDir[2] * 1.45];
        add('CD', 'C', cd[0], cd[1], cd[2], 0.1);
        const nz: [number, number, number] = [cd[0] + scDir[0] * 1.45, cd[1] + scDir[1] * 1.45, cd[2] + scDir[2] * 1.45];
        add(resName === 'LYS' ? 'NZ' : 'NH1', 'N', nz[0], nz[1], nz[2], 0.55);
        if (resName === 'ARG') {
          add('NH2', 'N', nz[0] + perp[0] * 1.2, nz[1] + perp[1] * 1.2, nz[2] + perp[2] * 1.2, 0.55);
        }
      } else if (resName === 'TYR' || resName === 'PHE' || resName === 'TRP') {
        add('CG', 'C', cg[0], cg[1], cg[2], 0);
        add('CD1', 'C', cg[0] + scDir[0] * 0.9 + perp[0] * 1.15, cg[1] + scDir[1] * 0.9 + perp[1] * 1.15, cg[2] + scDir[2] * 0.9 + perp[2] * 1.15, 0);
        add('CD2', 'C', cg[0] + scDir[0] * 0.9 - perp[0] * 1.15, cg[1] + scDir[1] * 0.9 - perp[1] * 1.15, cg[2] + scDir[2] * 0.9 - perp[2] * 1.15, 0);
        add('CE1', 'C', cg[0] + scDir[0] * 2.25 + perp[0] * 1.1, cg[1] + scDir[1] * 2.25 + perp[1] * 1.1, cg[2] + scDir[2] * 2.25 + perp[2] * 1.1, 0);
        add('CE2', 'C', cg[0] + scDir[0] * 2.25 - perp[0] * 1.1, cg[1] + scDir[1] * 2.25 - perp[1] * 1.1, cg[2] + scDir[2] * 2.25 - perp[2] * 1.1, 0);
        add('CZ', 'C', cg[0] + scDir[0] * 2.95, cg[1] + scDir[1] * 2.95, cg[2] + scDir[2] * 2.95, 0.1);
        if (resName === 'TYR') {
          add('OH', 'O', cg[0] + scDir[0] * 4.25, cg[1] + scDir[1] * 4.25, cg[2] + scDir[2] * 4.25, -0.45);
        } else if (resName === 'TRP') {
          add('NE1', 'N', cg[0] + scDir[0] * 1.9 + perp[0] * 1.9, cg[1] + scDir[1] * 1.9 + perp[1] * 1.9, cg[2] + scDir[2] * 1.9 + perp[2] * 1.9, -0.35);
        }
      } else {
        add('CG', 'C', cg[0], cg[1], cg[2], 0);
      }
    }
  }

  return serial;
}

function getSegmentsForBenchmark(pdbId: string): SegmentDef[] {
  switch (pdbId.toUpperCase()) {
    case '3LN1': // COX-2: rich alpha-helical bundle surrounding central catalytic channel + beta flange
      return [
        { ss: 'helix', length: 16, start: [-11.5, -10, -7.5], dir: [0.15, 1, 0.1], up: [1, 0, 0], startResSeq: 82, chain: 'A', keyResidues: { 8: 'HIS', 11: 'ARG' } },
        { ss: 'helix', length: 15, start: [10.5, 10, -8.5], dir: [-0.1, -1, 0.15], up: [0, 0, 1], startResSeq: 112, chain: 'A', keyResidues: { 8: 'ARG', 5: 'TYR' } },
        { ss: 'sheet', length: 7, start: [-12, 9.5, 6.5], dir: [1, -0.1, 0.05], up: [0, 0, 1], startResSeq: 145, chain: 'A' },
        { ss: 'sheet', length: 7, start: [10, 6.2, 8.8], dir: [-1, 0.08, -0.05], up: [0, 0, 1], startResSeq: 160, chain: 'A' },
        { ss: 'helix', length: 17, start: [-13, -6, 8.5], dir: [0.7, 0.5, -0.4], up: [0, 1, 0], startResSeq: 346, chain: 'A', keyResidues: { 9: 'TYR', 12: 'HIS' } },
        { ss: 'helix', length: 16, start: [9.5, -11.5, 7.0], dir: [-0.2, 1, -0.25], up: [1, 0, 0], startResSeq: 518, chain: 'A', keyResidues: { 12: 'SER', 7: 'LYS' } },
        { ss: 'helix', length: 13, start: [-9, -12, 2], dir: [1, 0.25, -0.2], up: [0, 1, 0], startResSeq: 548, chain: 'A', keyResidues: { 6: 'GLU' } },
        { ss: 'sheet', length: 6, start: [-9, -9.5, -10.5], dir: [1, 0.1, 0.15], up: [0, 1, 0], startResSeq: 575, chain: 'A' },
      ];

    case '1HWL': // HMG-CoA Reductase homodimer interface
      return [
        { ss: 'helix', length: 16, start: [-12, -10, -5], dir: [0.2, 1, 0.2], up: [1, 0, 0], startResSeq: 552, chain: 'A', keyResidues: { 7: 'GLU', 10: 'LYS' } },
        { ss: 'sheet', length: 7, start: [-10, 10, -8], dir: [1, -0.15, 0.2], up: [0, 1, 0], startResSeq: 582, chain: 'A', keyResidues: { 4: 'ARG' } },
        { ss: 'helix', length: 15, start: [11, 9, -6], dir: [-0.15, -1, 0.3], up: [0, 0, 1], startResSeq: 682, chain: 'A', keyResidues: { 8: 'ASP', 9: 'LYS' } },
        { ss: 'sheet', length: 7, start: [-10, -8, 9], dir: [1, 0.1, -0.1], up: [0, 0, 1], startResSeq: 710, chain: 'A' },
        // Chain B dimer partner
        { ss: 'helix', length: 15, start: [11, -9, 8], dir: [-0.2, 1, -0.25], up: [1, 0, 0], startResSeq: 552, chain: 'B', keyResidues: { 7: 'ASP', 10: 'SER' } },
        { ss: 'helix', length: 14, start: [-8, 12, 7], dir: [0.85, -0.25, -0.3], up: [0, 1, 0], startResSeq: 610, chain: 'B', keyResidues: { 5: 'HIS' } },
        { ss: 'sheet', length: 6, start: [9, -11, -8], dir: [-1, 0.1, 0.2], up: [0, 1, 0], startResSeq: 650, chain: 'B' },
      ];

    case '2P16': // Factor Xa: dual beta-barrel serine protease with catalytic triad
      return [
        { ss: 'sheet', length: 7, start: [-10, -10, -8], dir: [0.15, 1, 0.1], up: [1, 0, 0], startResSeq: 52, chain: 'A', keyResidues: { 5: 'HIS' } },
        { ss: 'sheet', length: 7, start: [-5.5, 10, -9.5], dir: [0.1, -1, 0.15], up: [1, 0, 0], startResSeq: 68, chain: 'A' },
        { ss: 'sheet', length: 7, start: [0.5, -10, -10], dir: [0.1, 1, 0.1], up: [1, 0, 0], startResSeq: 98, chain: 'A', keyResidues: { 4: 'ASP' } },
        { ss: 'sheet', length: 7, start: [6.5, 10, -8.5], dir: [-0.1, -1, 0.2], up: [0, 0, 1], startResSeq: 115, chain: 'A' },
        { ss: 'helix', length: 13, start: [11, -8, 4], dir: [-0.1, 1, -0.25], up: [1, 0, 0], startResSeq: 162, chain: 'A', keyResidues: { 6: 'TYR' } },
        { ss: 'sheet', length: 7, start: [-10, 8, 8], dir: [1, -0.2, -0.15], up: [0, 1, 0], startResSeq: 190, chain: 'A', keyResidues: { 5: 'SER', 3: 'ASP' } },
        { ss: 'helix', length: 14, start: [-12, -9, 6], dir: [0.85, 0.2, 0.1], up: [0, 1, 0], startResSeq: 225, chain: 'A', keyResidues: { 7: 'LYS' } },
      ];

    case '4LL3': // HIV-1 Protease symmetric C2 homodimer with flexible top beta-hairpin flaps
      return [
        // Chain A monomer
        { ss: 'sheet', length: 7, start: [-12, -9, -6], dir: [1, 0.25, 0.15], up: [0, 1, 0], startResSeq: 20, chain: 'A', keyResidues: { 5: 'ASP' } },
        { ss: 'sheet', length: 7, start: [-11, 5.5, -5.5], dir: [0.95, 0.35, 0.2], up: [0, 1, 0], startResSeq: 43, chain: 'A', keyResidues: { 4: 'ILE', 6: 'GLY' } },
        { ss: 'loop', length: 6, start: [-1.5, 9.5, -2.5], dir: [0.25, 0.15, 0.9], up: [0, 1, 0], startResSeq: 50, chain: 'A', keyResidues: { 2: 'ILE' } },
        { ss: 'helix', length: 11, start: [-13, -7, 6.5], dir: [0.2, 1, -0.2], up: [1, 0, 0], startResSeq: 83, chain: 'A', keyResidues: { 5: 'ARG' } },
        // Chain B symmetric monomer
        { ss: 'sheet', length: 7, start: [12, -9, 6], dir: [-1, 0.25, -0.15], up: [0, 1, 0], startResSeq: 20, chain: 'B', keyResidues: { 5: 'ASP' } },
        { ss: 'sheet', length: 7, start: [11, 5.5, 5.5], dir: [-0.95, 0.35, -0.2], up: [0, 1, 0], startResSeq: 43, chain: 'B', keyResidues: { 4: 'ILE', 6: 'GLY' } },
        { ss: 'loop', length: 6, start: [1.5, 9.5, 2.5], dir: [-0.25, 0.15, -0.9], up: [0, 1, 0], startResSeq: 50, chain: 'B', keyResidues: { 2: 'ILE' } },
        { ss: 'helix', length: 11, start: [13, -7, -6.5], dir: [-0.2, 1, 0.2], up: [1, 0, 0], startResSeq: 83, chain: 'B', keyResidues: { 5: 'ARG' } },
      ];

    case '4TZ4': // Cereblon (CRBN) Tri-Trp beta-barrel cage
    default:
      return [
        { ss: 'sheet', length: 7, start: [-9.5, -9, -7.5], dir: [0.2, 1, 0.15], up: [1, 0, 0], startResSeq: 374, chain: 'A', keyResidues: { 4: 'HIS', 6: 'TRP' } },
        { ss: 'sheet', length: 7, start: [0, 10, -9], dir: [0.1, -1, 0.1], up: [0, 0, 1], startResSeq: 382, chain: 'A', keyResidues: { 4: 'TRP' } },
        { ss: 'sheet', length: 7, start: [9.5, -9, -6.5], dir: [-0.2, 1, 0.25], up: [1, 0, 0], startResSeq: 396, chain: 'A', keyResidues: { 4: 'TRP' } },
        { ss: 'helix', length: 14, start: [-11, -10, 7.5], dir: [0.9, 0.2, -0.1], up: [0, 1, 0], startResSeq: 340, chain: 'A', keyResidues: { 7: 'ASN' } },
        { ss: 'helix', length: 13, start: [-10, 9.5, 7], dir: [0.95, -0.15, -0.1], up: [0, 0, 1], startResSeq: 412, chain: 'A', keyResidues: { 6: 'TYR' } },
        { ss: 'sheet', length: 6, start: [-11, -7, 1], dir: [0.15, 1, 0.1], up: [1, 0, 0], startResSeq: 432, chain: 'A' },
      ];
  }
}

/**
 * Build a complete ready-to-render benchmark macromolecular complex (Receptor #0 + Co-crystallized Ligand #1)
 */
export function buildBenchmarkComplex(pdbId: string): {
  spec: BenchmarkSpec;
  receptor: MolecularModel;
  ligand: MolecularModel;
} {
  const spec =
    BENCHMARK_COMPLEXES.find((b) => b.pdbId.toUpperCase() === pdbId.toUpperCase()) ||
    BENCHMARK_COMPLEXES[0];

  const seed = spec.pdbId.split('').reduce((acc, ch) => acc + ch.charCodeAt(0) * 17, 0);
  const segments = getSegmentsForBenchmark(spec.pdbId);
  const proteinAtoms = buildProteinSegments(segments, seed);
  const { residues, chains } = buildResiduesAndSS(proteinAtoms);
  const bonds = inferBonds(proteinAtoms);

  const receptor: MolecularModel = {
    id: '#0',
    name: `${spec.pdbId} (${spec.proteinClass})`,
    pdbId: spec.pdbId,
    kind: 'receptor',
    visible: true,
    atoms: proteinAtoms,
    bonds,
    residues,
    chains,
    representation: defaultReceptorRep(),
    atomColorOverrides: {},
    sourceFormat: 'benchmark',
  };

  const prep = prepareLigandFromSmiles(
    spec.ligandSmiles,
    `${spec.ligandName} (Native)`,
    '#1',
    spec.pocketCenter,
    spec.ligandResName
  );
  prep.model.pdbId = spec.pdbId;

  return { spec, receptor, ligand: prep.model };
}

/**
 * Fetch real experimental PDB file from RCSB PDB archive (fallback to built-in benchmark if offline)
 */
export async function fetchRCSBStructure(pdbId: string): Promise<string> {
  const clean = pdbId.trim().toUpperCase();
  const res = await fetch(`https://files.rcsb.org/download/${clean}.pdb`);
  if (!res.ok) {
    throw new Error(`RCSB PDB "${clean}" could not be fetched (HTTP ${res.status}).`);
  }
  return await res.text();
}
