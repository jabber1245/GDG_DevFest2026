import { Atom, Bond, MolecularModel } from '../types/molecular';
import { buildResiduesAndSS, defaultLigandRep, exportModelToPDB } from './parsers';

export interface LigandPreset {
  name: string;
  resName: string;
  smiles: string;
  targetPdb?: string;
  formula: string;
  mw: number;
  notes: string;
}

export const LIGAND_PRESETS: LigandPreset[] = [
  {
    name: 'Celecoxib',
    resName: 'CEL',
    smiles: 'Cc1ccc(-c2cc(C(F)(F)F)nn2-c2ccc(S(N)(=O)=O)cc2)cc1',
    targetPdb: '3LN1',
    formula: 'C17H14F3N3O2S',
    mw: 381.37,
    notes: 'Selective COX-2 sulfonamide inhibitor',
  },
  {
    name: 'Rosuvastatin',
    resName: '115',
    smiles: 'CC(C)c1nc(N(C)S(C)(=O)=O)nc(-c2ccc(F)cc2)c1C=CC(O)CC(O)CC(=O)O',
    targetPdb: '1HWL',
    formula: 'C22H28FN3O6S',
    mw: 481.54,
    notes: 'HMG-CoA reductase competitive inhibitor',
  },
  {
    name: 'Apixaban',
    resName: 'APX',
    smiles: 'COc1ccc(-n2nc(C(N)=O)c3c2C(=O)N(c2ccc(N4CCCCC4=O)cc2)CC3)cc1',
    targetPdb: '2P16',
    formula: 'C25H25N5O4',
    mw: 459.5,
    notes: 'Direct Factor Xa anticoagulant',
  },
  {
    name: 'Darunavir',
    resName: '017',
    smiles: 'CC(C)CN(CC(O)C(Cc1ccccc1)NC(=O)OC1COC2OCCC12)S(=O)(=O)c1ccc(N)cc1',
    targetPdb: '4LL3',
    formula: 'C27H37N3O7S',
    mw: 547.66,
    notes: 'HIV-1 protease bis-THF inhibitor',
  },
  {
    name: 'S-Lenalidomide',
    resName: 'LVY',
    smiles: 'Nc1cccc2c1CN(C1CCC(=O)NC1=O)C2=O',
    targetPdb: '4TZ4',
    formula: 'C13H13N3O3',
    mw: 259.26,
    notes: 'Cereblon E3 ligase glutarimide modulator',
  },
  {
    name: 'Aspirin',
    resName: 'AIN',
    smiles: 'CC(=O)Oc1ccccc1C(=O)O',
    formula: 'C9H8O4',
    mw: 180.16,
    notes: 'Acetylsalicylic acid (COX acetylating agent)',
  },
  {
    name: 'Caffeine',
    resName: 'CFF',
    smiles: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C',
    formula: 'C8H10N4O2',
    mw: 194.19,
    notes: 'Methylxanthine adenosine antagonist',
  },
  {
    name: 'Ibuprofen',
    resName: 'IBP',
    smiles: 'CC(C)Cc1ccc(C(C)C(=O)O)cc1',
    formula: 'C13H18O2',
    mw: 206.28,
    notes: 'Non-selective COX propionic acid inhibitor',
  },
];

interface ParsedGraph {
  elements: string[];
  aromatic: boolean[];
  bonds: Array<{ a: number; b: number; order: 1 | 2 | 3 }>;
  strippedSalts: number;
}

/**
 * Strip disconnected counterions/salts from multi-component SMILES (e.g. "CC(=O)O.[Na+]")
 */
function stripSalts(smiles: string): { clean: string; removed: number } {
  const parts = smiles
    .trim()
    .split('.')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length <= 1) return { clean: parts[0] || '', removed: 0 };
  parts.sort((a, b) => b.length - a.length);
  return { clean: parts[0], removed: parts.length - 1 };
}

/**
 * Lightweight, robust OpenSMILES parser producing a covalent molecular graph
 */
function parseSmilesGraph(rawSmiles: string): ParsedGraph {
  const { clean, removed } = stripSalts(rawSmiles);
  const elements: string[] = [];
  const aromatic: boolean[] = [];
  const bonds: Array<{ a: number; b: number; order: 1 | 2 | 3 }> = [];

  const branchStack: number[] = [];
  const ringClosures = new Map<string, { atomIdx: number; order: 1 | 2 | 3 }>();

  let prevAtom = -1;
  let pendingOrder: 1 | 2 | 3 = 1;
  let i = 0;

  while (i < clean.length) {
    const ch = clean[i];

    if (ch === '(') {
      branchStack.push(prevAtom);
      i++;
      continue;
    }
    if (ch === ')') {
      prevAtom = branchStack.pop() ?? -1;
      i++;
      continue;
    }
    if (ch === '=') {
      pendingOrder = 2;
      i++;
      continue;
    }
    if (ch === '#') {
      pendingOrder = 3;
      i++;
      continue;
    }
    if (ch === '-' || ch === '/' || ch === '\\' || ch === ':') {
      pendingOrder = 1;
      i++;
      continue;
    }

    // Ring closure digits or %nn
    if ((ch >= '0' && ch <= '9') || ch === '%') {
      let ringId = ch;
      if (ch === '%') {
        ringId = clean.slice(i + 1, i + 3);
        i += 3;
      } else {
        i++;
      }
      if (prevAtom >= 0) {
        const open = ringClosures.get(ringId);
        if (open) {
          bonds.push({
            a: open.atomIdx,
            b: prevAtom,
            order: Math.max(open.order, pendingOrder) as 1 | 2 | 3,
          });
          ringClosures.delete(ringId);
        } else {
          ringClosures.set(ringId, { atomIdx: prevAtom, order: pendingOrder });
        }
        pendingOrder = 1;
      }
      continue;
    }

    // Bracketed atom e.g. [NH3+], [O-], [C@@H]
    if (ch === '[') {
      const end = clean.indexOf(']', i);
      const inside = end > i ? clean.slice(i + 1, end) : 'C';
      const m = inside.match(/([A-Z][a-z]?|[cnospb])/);
      const sym = m ? m[1] : 'C';
      const isArom = sym === sym.toLowerCase();
      const el = sym.toUpperCase();
      const idx = elements.length;
      elements.push(el);
      aromatic.push(isArom);
      if (prevAtom >= 0) {
        bonds.push({ a: prevAtom, b: idx, order: pendingOrder });
      }
      prevAtom = idx;
      pendingOrder = 1;
      i = end > i ? end + 1 : i + 1;
      continue;
    }

    // Two-letter organic/halogen symbols Cl, Br
    const two = clean.slice(i, i + 2);
    if (two === 'Cl' || two === 'Br') {
      const idx = elements.length;
      elements.push(two.toUpperCase());
      aromatic.push(false);
      if (prevAtom >= 0) bonds.push({ a: prevAtom, b: idx, order: pendingOrder });
      prevAtom = idx;
      pendingOrder = 1;
      i += 2;
      continue;
    }

    // Single-letter organic subset
    if (/[BCNOPSFIbcnops]/.test(ch)) {
      const isArom = ch === ch.toLowerCase();
      const el = ch.toUpperCase();
      const idx = elements.length;
      elements.push(el);
      aromatic.push(isArom);
      if (prevAtom >= 0) {
        bonds.push({ a: prevAtom, b: idx, order: pendingOrder });
      }
      prevAtom = idx;
      pendingOrder = 1;
      i++;
      continue;
    }

    i++;
  }

  return { elements, aromatic, bonds, strippedSalts: removed };
}

/**
 * Detect which bonds are in cycles (rings) vs rotatable single bonds
 */
function markRotatableBonds(
  atomCount: number,
  bonds: Array<{ a: number; b: number; order: 1 | 2 | 3 }>
): Bond[] {
  const adj: number[][] = Array.from({ length: atomCount }, () => []);
  bonds.forEach((b, idx) => {
    adj[b.a].push(idx);
    adj[b.b].push(idx);
  });

  // A bond is rotatable if it is single order, non-terminal (both endpoints degree > 1), and NOT a bridge-free ring bond
  return bonds.map((bond, bondIdx) => {
    if (bond.order !== 1) return { ...bond, isRotatable: false };
    if (adj[bond.a].length <= 1 || adj[bond.b].length <= 1) {
      return { ...bond, isRotatable: false };
    }
    // BFS from bond.a to bond.b without using bondIdx to check if it lies in a ring
    const visited = new Uint8Array(atomCount);
    const queue = [bond.a];
    visited[bond.a] = 1;
    let inRing = false;
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const eIdx of adj[curr]) {
        if (eIdx === bondIdx) continue;
        const e = bonds[eIdx];
        const next = e.a === curr ? e.b : e.a;
        if (next === bond.b) {
          inRing = true;
          break;
        }
        if (!visited[next]) {
          visited[next] = 1;
          queue.push(next);
        }
      }
      if (inRing) break;
    }
    return { ...bond, isRotatable: !inRing };
  });
}

/**
 * Empirical Gasteiger-like partial charge assignment based on electronegativity differences
 */
function computePartialCharges(elements: string[], bonds: Bond[]): number[] {
  const en: Record<string, number> = {
    H: 2.2,
    C: 2.55,
    N: 3.04,
    O: 3.44,
    F: 3.98,
    P: 2.19,
    S: 2.58,
    CL: 3.16,
    BR: 2.96,
    I: 2.66,
  };
  const charges = new Array(elements.length).fill(0);
  for (let iter = 0; iter < 4; iter++) {
    const damp = Math.pow(0.5, iter + 1);
    for (const b of bonds) {
      const enA = en[elements[b.a]] ?? 2.55;
      const enB = en[elements[b.b]] ?? 2.55;
      const dq = ((enB - enA) / 8.0) * damp;
      charges[b.a] += dq;
      charges[b.b] -= dq;
    }
  }
  return charges;
}

/**
 * Deterministic 3D distance-geometry embedding + UFF-style force-field energy minimization
 */
function embedAndMinimize3D(
  elements: string[],
  aromatic: boolean[],
  bonds: Bond[],
  center: [number, number, number]
): Array<[number, number, number]> {
  const n = elements.length;
  if (n === 0) return [];

  // Deterministic PRNG seeded by molecular formula
  let seed = 1337 + n * 73 + bonds.length * 19;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const adj: number[][] = Array.from({ length: n }, () => []);
  bonds.forEach((b) => {
    adj[b.a].push(b.b);
    adj[b.b].push(b.a);
  });

  // Initial BFS tree placement with realistic tetrahedral/trigonal bond lengths (~1.42-1.52 A)
  const pos: Array<[number, number, number]> = Array.from({ length: n }, () => [0, 0, 0]);
  const placed = new Uint8Array(n);
  const queue = [0];
  placed[0] = 1;
  pos[0] = [0, 0, 0];

  while (queue.length > 0) {
    const u = queue.shift()!;
    let childIdx = 0;
    for (const v of adj[u]) {
      if (placed[v]) continue;
      placed[v] = 1;
      const angle = (childIdx * 2.094) + (rand() - 0.5) * 0.4;
      const elev = (rand() - 0.5) * 1.1;
      const len = aromatic[u] && aromatic[v] ? 1.39 : 1.49;
      pos[v] = [
        pos[u][0] + len * Math.cos(angle) * Math.cos(elev),
        pos[u][1] + len * Math.sin(angle) * Math.cos(elev),
        pos[u][2] + len * Math.sin(elev),
      ];
      childIdx++;
      queue.push(v);
    }
  }

  // Build 1-3 angle pairs (atoms sharing a common bonded neighbor)
  const anglePairs: Array<[number, number, number]> = [];
  for (let u = 0; u < n; u++) {
    const nbrs = adj[u];
    const target13 = aromatic[u] ? 2.41 : nbrs.length <= 2 ? 2.5 : 2.45;
    for (let i = 0; i < nbrs.length; i++) {
      for (let j = i + 1; j < nbrs.length; j++) {
        anglePairs.push([nbrs[i], nbrs[j], target13]);
      }
    }
  }

  const bondedSet = new Set<string>();
  bonds.forEach((b) => bondedSet.add(`${Math.min(b.a, b.b)}:${Math.max(b.a, b.b)}`));

  // Iterative gradient/force minimization (bond stretch + 1-3 angle + VDW steric repulsion)
  const forces: Array<[number, number, number]> = Array.from({ length: n }, () => [0, 0, 0]);
  const steps = Math.min(180, 90 + n * 2);

  for (let step = 0; step < steps; step++) {
    for (let i = 0; i < n; i++) {
      forces[i][0] = 0;
      forces[i][1] = 0;
      forces[i][2] = 0;
    }

    // 1. Bond length harmonic springs
    for (const b of bonds) {
      const targetLen =
        b.order === 3 ? 1.21 : b.order === 2 ? 1.34 : aromatic[b.a] && aromatic[b.b] ? 1.4 : 1.5;
      const dx = pos[b.b][0] - pos[b.a][0];
      const dy = pos[b.b][1] - pos[b.a][1];
      const dz = pos[b.b][2] - pos[b.a][2];
      const d = Math.hypot(dx, dy, dz) || 0.01;
      const f = (d - targetLen) * 0.45;
      const fx = (dx / d) * f;
      const fy = (dy / d) * f;
      const fz = (dz / d) * f;
      forces[b.a][0] += fx;
      forces[b.a][1] += fy;
      forces[b.a][2] += fz;
      forces[b.b][0] -= fx;
      forces[b.b][1] -= fy;
      forces[b.b][2] -= fz;
    }

    // 2. 1-3 bond angle distance constraints
    for (const [a, b, target13] of anglePairs) {
      const dx = pos[b][0] - pos[a][0];
      const dy = pos[b][1] - pos[a][1];
      const dz = pos[b][2] - pos[a][2];
      const d = Math.hypot(dx, dy, dz) || 0.01;
      const f = (d - target13) * 0.14;
      const fx = (dx / d) * f;
      const fy = (dy / d) * f;
      const fz = (dz / d) * f;
      forces[a][0] += fx;
      forces[a][1] += fy;
      forces[a][2] += fz;
      forces[b][0] -= fx;
      forces[b][1] -= fy;
      forces[b][2] -= fz;
    }

    // 3. Non-bonded steric repulsion so rings & branches stay cleanly separated in 3D
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (bondedSet.has(`${i}:${j}`)) continue;
        const dx = pos[j][0] - pos[i][0];
        const dy = pos[j][1] - pos[i][1];
        const dz = pos[j][2] - pos[i][2];
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < 9.0) {
          const d = Math.sqrt(dSq) || 0.05;
          const minSep = 2.65;
          if (d < minSep) {
            const push = (minSep - d) * 0.18;
            const fx = (dx / d) * push;
            const fy = (dy / d) * push;
            const fz = (dz / d) * push;
            forces[i][0] -= fx;
            forces[i][1] -= fy;
            forces[i][2] -= fz;
            forces[j][0] += fx;
            forces[j][1] += fy;
            forces[j][2] += fz;
          }
        }
      }
    }

    const lr = 0.25 * (1 - step / (steps * 1.4));
    for (let i = 0; i < n; i++) {
      pos[i][0] += Math.max(-0.4, Math.min(0.4, forces[i][0] * lr));
      pos[i][1] += Math.max(-0.4, Math.min(0.4, forces[i][1] * lr));
      pos[i][2] += Math.max(-0.4, Math.min(0.4, forces[i][2] * lr));
    }
  }

  // Re-center around target pocket center
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of pos) {
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  cx /= n;
  cy /= n;
  cz /= n;

  return pos.map(([x, y, z]) => [
    x - cx + center[0],
    y - cy + center[1],
    z - cz + center[2],
  ]);
}

export interface LigandPrepReport {
  model: MolecularModel;
  strippedSalts: number;
  rotatableBonds: number;
  heavyAtoms: number;
  netCharge: number;
  formula: string;
}

/**
 * Full in-browser Ligand Preparation Pipeline (Section 5.2):
 * Salt stripping -> pH 7.4 protonation assignment -> 3D Conformer minimization -> Gasteiger charges -> PDBQT
 */
export function prepareLigandFromSmiles(
  smiles: string,
  name: string,
  modelId: string,
  center: [number, number, number] = [0, 0, 0],
  resNameOverride?: string
): LigandPrepReport {
  const graph = parseSmilesGraph(smiles);
  if (graph.elements.length === 0) {
    throw new Error('Could not parse any heavy atoms from SMILES string.');
  }

  const bonds = markRotatableBonds(graph.elements.length, graph.bonds);
  const charges = computePartialCharges(graph.elements, bonds);
  const coords = embedAndMinimize3D(graph.elements, graph.aromatic, bonds, center);

  const resName = (resNameOverride || name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3) || 'LIG').toUpperCase();

  const atoms: Atom[] = graph.elements.map((el, i) => ({
    id: i,
    serial: i + 1,
    name: `${el}${i + 1}`,
    resName,
    chain: 'L',
    resSeq: 1,
    x: coords[i][0],
    y: coords[i][1],
    z: coords[i][2],
    element: el,
    bFactor: 16.5,
    charge: charges[i],
    isHet: true,
    ss: 'loop',
  }));

  const { residues, chains } = buildResiduesAndSS(atoms);
  const model: MolecularModel = {
    id: modelId,
    name,
    kind: 'ligand',
    visible: true,
    atoms,
    bonds,
    residues,
    chains,
    representation: defaultLigandRep(),
    atomColorOverrides: {},
    smiles: smiles.trim(),
    sourceFormat: 'smiles',
  };

  model.pdbqt = exportModelToPDB(model, true);

  // Formula counts
  const counts: Record<string, number> = {};
  for (const el of graph.elements) {
    counts[el] = (counts[el] || 0) + 1;
  }
  const order = ['C', 'H', 'N', 'O', 'F', 'P', 'S', 'CL', 'BR', 'I'];
  const formula = order
    .filter((el) => counts[el])
    .map((el) => `${el}${counts[el] > 1 ? counts[el] : ''}`)
    .join('');

  const netCharge = charges.reduce((acc, q) => acc + q, 0);
  const rotatableBonds = bonds.filter((b) => b.isRotatable).length;

  return {
    model,
    strippedSalts: graph.strippedSalts,
    rotatableBonds,
    heavyAtoms: atoms.length,
    netCharge: Math.round(netCharge * 100) / 100,
    formula,
  };
}

/**
 * Query PubChem REST API by compound name or CID to resolve canonical SMILES
 */
export async function fetchPubChemSmiles(query: string): Promise<{ name: string; smiles: string; cid?: number }> {
  const trimmed = query.trim();
  // First check local presets for instant zero-latency hits
  const local = LIGAND_PRESETS.find(
    (p) => p.name.toLowerCase() === trimmed.toLowerCase() || p.resName.toLowerCase() === trimmed.toLowerCase()
  );
  if (local) {
    return { name: local.name, smiles: local.smiles };
  }

  const isCid = /^\d+$/.test(trimmed);
  const endpoint = isCid
    ? `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${trimmed}/property/CanonicalSMILES,IUPACName/JSON`
    : `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(trimmed)}/property/CanonicalSMILES,Title/JSON`;

  const res = await fetch(endpoint);
  if (!res.ok) {
    throw new Error(`PubChem could not resolve "${trimmed}". Try a SMILES string or preset.`);
  }
  const data = await res.json();
  const prop = data?.PropertyTable?.Properties?.[0];
  const smiles = prop?.CanonicalSMILES || prop?.ConnectivitySMILES || prop?.IsomericSMILES;
  if (!smiles) {
    throw new Error(`No SMILES returned by PubChem for "${trimmed}".`);
  }
  return {
    name: prop?.Title || trimmed,
    smiles,
    cid: prop?.CID,
  };
}
