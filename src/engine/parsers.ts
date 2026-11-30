import {
  Atom,
  Bond,
  MolecularModel,
  RepresentationSettings,
  ResidueInfo,
  SecondaryStructure,
} from '../types/molecular';
import { getCovalentRadius } from './constants';

export function defaultReceptorRep(): RepresentationSettings {
  return {
    cartoon: true,
    sticks: false,
    spheres: false,
    surface: false,
    surfaceOpacity: 0.28,
    surfaceColorMode: 'electrostatic',
    colorScheme: 'ss',
  };
}

export function defaultLigandRep(): RepresentationSettings {
  return {
    cartoon: false,
    sticks: true,
    spheres: false,
    surface: false,
    surfaceOpacity: 0.35,
    surfaceColorMode: 'electrostatic',
    colorScheme: 'element',
  };
}

/**
 * Infer covalent bonds via spatial hashing grid (fast O(N) for thousands of atoms)
 */
export function inferBonds(atoms: Atom[]): Bond[] {
  const bonds: Bond[] = [];
  if (atoms.length === 0) return bonds;

  const cellSize = 2.4;
  const grid = new Map<string, number[]>();

  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i];
    const cx = Math.floor(a.x / cellSize);
    const cy = Math.floor(a.y / cellSize);
    const cz = Math.floor(a.z / cellSize);
    const key = `${cx},${cy},${cz}`;
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(i);
  }

  const seen = new Set<string>();

  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i];
    const cx = Math.floor(a.x / cellSize);
    const cy = Math.floor(a.y / cellSize);
    const cz = Math.floor(a.z / cellSize);
    const rA = getCovalentRadius(a.element);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!bucket) continue;

          for (let k = 0; k < bucket.length; k++) {
            const j = bucket[k];
            if (j <= i) continue;
            const b = atoms[j];

            // Don't bond across different chains or protein-to-hetatm
            if (a.chain !== b.chain) continue;
            if (a.isHet !== b.isHet) continue;

            const ddx = a.x - b.x;
            const ddy = a.y - b.y;
            const ddz = a.z - b.z;
            const distSq = ddx * ddx + ddy * ddy + ddz * ddz;
            const maxDist = rA + getCovalentRadius(b.element) + 0.42;
            if (distSq > 0.16 && distSq <= maxDist * maxDist) {
              const pairKey = `${i}:${j}`;
              if (!seen.has(pairKey)) {
                seen.add(pairKey);
                bonds.push({ a: i, b: j, order: 1 });
              }
            }
          }
        }
      }
    }
  }

  return bonds;
}

/**
 * Build residue index table and infer DSSP-like secondary structure if not already set
 */
export function buildResiduesAndSS(
  atoms: Atom[],
  ssRanges?: Array<{ chain: string; start: number; end: number; ss: SecondaryStructure }>
): { residues: ResidueInfo[]; chains: string[] } {
  const residueMap = new Map<string, ResidueInfo>();
  const chainSet = new Set<string>();

  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    chainSet.add(atom.chain);

    // Apply explicit HELIX/SHEET ranges if present
    if (ssRanges && !atom.isHet) {
      for (let r = 0; r < ssRanges.length; r++) {
        const rng = ssRanges[r];
        if (rng.chain === atom.chain && atom.resSeq >= rng.start && atom.resSeq <= rng.end) {
          atom.ss = rng.ss;
          break;
        }
      }
    }

    const key = `${atom.chain}:${atom.resSeq}:${atom.isHet ? 'H' : 'P'}`;
    let res = residueMap.get(key);
    if (!res) {
      res = {
        chain: atom.chain,
        resSeq: atom.resSeq,
        resName: atom.resName,
        ss: atom.ss,
        isHet: atom.isHet,
        atomIndices: [],
      };
      residueMap.set(key, res);
    }
    res.atomIndices.push(i);
    if (atom.name === 'CA') res.caIndex = i;
    if (atom.name === 'O') res.oIndex = i;
  }

  const residues = Array.from(residueMap.values());

  // If no explicit SS ranges were provided and all non-het atoms are loop, run CA-distance DSSP geometric heuristic
  const hasExplicitSS = residues.some((r) => !r.isHet && r.ss !== 'loop');
  if (!hasExplicitSS) {
    const byChain = new Map<string, ResidueInfo[]>();
    for (const r of residues) {
      if (r.isHet || r.caIndex === undefined) continue;
      let list = byChain.get(r.chain);
      if (!list) {
        list = [];
        byChain.set(r.chain, list);
      }
      list.push(r);
    }

    for (const list of byChain.values()) {
      list.sort((a, b) => a.resSeq - b.resSeq);
      for (let i = 0; i < list.length; i++) {
        if (i + 3 < list.length) {
          const ca0 = atoms[list[i].caIndex!];
          const ca3 = atoms[list[i + 3].caIndex!];
          const d03 = Math.hypot(ca3.x - ca0.x, ca3.y - ca0.y, ca3.z - ca0.z);
          // Alpha helix i -> i+3 CA distance is ~5.0-5.8 A
          if (d03 >= 4.4 && d03 <= 6.2) {
            for (let k = i; k <= i + 3; k++) {
              list[k].ss = 'helix';
              for (const idx of list[k].atomIndices) atoms[idx].ss = 'helix';
            }
          } else if (d03 >= 9.2 && d03 <= 11.5) {
            // Extended beta strand i -> i+3 CA distance is ~9.5-10.8 A
            for (let k = i; k <= i + 3; k++) {
              if (list[k].ss === 'loop') {
                list[k].ss = 'sheet';
                for (const idx of list[k].atomIndices) atoms[idx].ss = 'sheet';
              }
            }
          }
        }
      }
    }
  }

  return { residues, chains: Array.from(chainSet).sort() };
}

function guessElementFromAtomName(name: string, explicitEl: string): string {
  const clean = explicitEl.trim().toUpperCase();
  if (clean && /^[A-Z]{1,2}$/.test(clean)) return clean;
  const trimmed = name.trim().toUpperCase().replace(/[0-9]/g, '');
  if (trimmed.startsWith('CL')) return 'CL';
  if (trimmed.startsWith('BR')) return 'BR';
  if (trimmed.startsWith('ZN')) return 'ZN';
  if (trimmed.startsWith('MG')) return 'MG';
  if (trimmed.startsWith('FE')) return 'FE';
  return trimmed[0] || 'C';
}

/**
 * Parse standard PDB or PDBQT text into receptor + optional co-crystallized ligand models
 */
export function parsePDB(
  pdbText: string,
  name: string,
  baseModelIndex: number,
  pdbId?: string
): { receptor: MolecularModel | null; ligand: MolecularModel | null } {
  const lines = pdbText.split(/\r?\n/);
  const proteinAtoms: Atom[] = [];
  const ligandAtoms: Atom[] = [];
  const ssRanges: Array<{ chain: string; start: number; end: number; ss: SecondaryStructure }> = [];
  const conectPairs: Array<[number, number]> = [];

  for (const line of lines) {
    const rec = line.slice(0, 6).trim();
    if (rec === 'HELIX') {
      const chain = line.slice(19, 20).trim() || 'A';
      const start = parseInt(line.slice(21, 25).trim(), 10);
      const end = parseInt(line.slice(33, 37).trim(), 10);
      if (!isNaN(start) && !isNaN(end)) {
        ssRanges.push({ chain, start, end, ss: 'helix' });
      }
    } else if (rec === 'SHEET') {
      const chain = line.slice(21, 22).trim() || 'A';
      const start = parseInt(line.slice(22, 26).trim(), 10);
      const end = parseInt(line.slice(33, 37).trim(), 10);
      if (!isNaN(start) && !isNaN(end)) {
        ssRanges.push({ chain, start, end, ss: 'sheet' });
      }
    } else if (rec === 'ATOM' || rec === 'HETATM') {
      const resName = line.slice(17, 20).trim().toUpperCase() || 'UNK';
      // Skip water molecules to keep pockets clean
      if (resName === 'HOH' || resName === 'WAT' || resName === 'DOD') continue;

      const altLoc = line.slice(16, 17).trim();
      if (altLoc && altLoc !== 'A' && altLoc !== '1') continue;

      const serial = parseInt(line.slice(6, 11).trim(), 10) || proteinAtoms.length + ligandAtoms.length + 1;
      const atomName = line.slice(12, 16).trim() || 'C';
      const chain = line.slice(21, 22).trim() || 'A';
      const resSeq = parseInt(line.slice(22, 26).trim(), 10) || 1;
      const x = parseFloat(line.slice(30, 38).trim());
      const y = parseFloat(line.slice(38, 46).trim());
      const z = parseFloat(line.slice(46, 54).trim());
      if (isNaN(x) || isNaN(y) || isNaN(z)) continue;

      const bFactor = parseFloat(line.slice(60, 66).trim()) || 25.0;
      const element = guessElementFromAtomName(atomName, line.slice(76, 78));
      const chargeStr = line.slice(70, 76).trim();
      const charge = !isNaN(parseFloat(chargeStr)) && line.length >= 76 ? parseFloat(chargeStr) : 0;

      const isHet = rec === 'HETATM';
      const atom: Atom = {
        id: 0,
        serial,
        name: atomName,
        resName,
        chain,
        resSeq,
        x,
        y,
        z,
        element,
        bFactor,
        charge,
        isHet,
        ss: 'loop',
      };

      if (isHet) {
        atom.id = ligandAtoms.length;
        ligandAtoms.push(atom);
      } else {
        atom.id = proteinAtoms.length;
        proteinAtoms.push(atom);
      }
    } else if (rec === 'CONECT') {
      const a = parseInt(line.slice(6, 11).trim(), 10);
      if (isNaN(a)) continue;
      for (let pos = 11; pos <= 26; pos += 5) {
        const b = parseInt(line.slice(pos, pos + 5).trim(), 10);
        if (!isNaN(b) && b > a) conectPairs.push([a, b]);
      }
    } else if (rec === 'ENDMDL' && proteinAtoms.length > 0) {
      // Load first NMR model cleanly
      break;
    }
  }

  // Filter ligand atoms to largest non-ion organic ligand if multiple HETATMs exist
  let filteredLigandAtoms = ligandAtoms;
  if (ligandAtoms.length > 0) {
    const hetGroups = new Map<string, Atom[]>();
    for (const a of ligandAtoms) {
      const key = `${a.chain}:${a.resName}:${a.resSeq}`;
      const list = hetGroups.get(key) || [];
      list.push(a);
      hetGroups.set(key, list);
    }
    let bestGroup: Atom[] = [];
    for (const grp of hetGroups.values()) {
      if (grp.length > bestGroup.length) bestGroup = grp;
    }
    if (bestGroup.length >= 5) {
      filteredLigandAtoms = bestGroup.map((a, idx) => ({ ...a, id: idx }));
    }
  }

  let receptor: MolecularModel | null = null;
  let ligand: MolecularModel | null = null;

  if (proteinAtoms.length > 0) {
    const { residues, chains } = buildResiduesAndSS(proteinAtoms, ssRanges);
    const bonds = inferBonds(proteinAtoms);
    receptor = {
      id: `#${baseModelIndex}`,
      name,
      pdbId,
      kind: 'receptor',
      visible: true,
      atoms: proteinAtoms,
      bonds,
      residues,
      chains,
      representation: defaultReceptorRep(),
      atomColorOverrides: {},
      sourceFormat: 'pdb',
    };
  }

  if (filteredLigandAtoms.length > 0) {
    const ligIdx = receptor ? baseModelIndex + 1 : baseModelIndex;
    const { residues, chains } = buildResiduesAndSS(filteredLigandAtoms);
    const serialMap = new Map<number, number>();
    filteredLigandAtoms.forEach((a, i) => serialMap.set(a.serial, i));
    let bonds = inferBonds(filteredLigandAtoms);
    if (conectPairs.length > 0) {
      const existing = new Set(bonds.map((b) => `${Math.min(b.a, b.b)}:${Math.max(b.a, b.b)}`));
      for (const [sa, sb] of conectPairs) {
        const ia = serialMap.get(sa);
        const ib = serialMap.get(sb);
        if (ia !== undefined && ib !== undefined) {
          const key = `${Math.min(ia, ib)}:${Math.max(ia, ib)}`;
          if (!existing.has(key)) {
            existing.add(key);
            bonds.push({ a: ia, b: ib, order: 1 });
          }
        }
      }
    }
    const ligResName = filteredLigandAtoms[0]?.resName || 'LIG';
    ligand = {
      id: `#${ligIdx}`,
      name: `${ligResName} Ligand`,
      pdbId,
      kind: 'ligand',
      visible: true,
      atoms: filteredLigandAtoms,
      bonds,
      residues,
      chains,
      representation: defaultLigandRep(),
      atomColorOverrides: {},
      sourceFormat: 'pdb',
    };
  }

  return { receptor, ligand };
}

/**
 * Parse mmCIF (.cif) _atom_site records
 */
export function parseMMCIF(
  cifText: string,
  name: string,
  baseModelIndex: number,
  pdbId?: string
): { receptor: MolecularModel | null; ligand: MolecularModel | null } {
  const lines = cifText.split(/\r?\n/);
  const columns: string[] = [];
  let inAtomSite = false;
  const proteinAtoms: Atom[] = [];
  const ligandAtoms: Atom[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) {
      if (inAtomSite && columns.length > 0 && proteinAtoms.length + ligandAtoms.length > 0) {
        inAtomSite = false;
      }
      continue;
    }

    if (line.startsWith('_atom_site.')) {
      inAtomSite = true;
      columns.push(line.split(/\s+/)[0]);
      continue;
    }

    if (inAtomSite && columns.length > 0) {
      if (line.startsWith('loop_') || line.startsWith('_')) {
        if (proteinAtoms.length + ligandAtoms.length > 0) break;
        continue;
      }

      const tokens = line.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g);
      if (!tokens || tokens.length < columns.length) continue;

      const getCol = (colName: string) => {
        const idx = columns.indexOf(colName);
        return idx >= 0 ? tokens[idx].replace(/^["']|["']$/g, '') : '';
      };

      const group = getCol('_atom_site.group_PDB') || 'ATOM';
      const resName = (getCol('_atom_site.label_comp_id') || getCol('_atom_site.auth_comp_id') || 'UNK').toUpperCase();
      if (resName === 'HOH' || resName === 'WAT') continue;

      const modelNum = getCol('_atom_site.pdbx_PDB_model_num');
      if (modelNum && modelNum !== '1') continue;

      const x = parseFloat(getCol('_atom_site.Cartn_x'));
      const y = parseFloat(getCol('_atom_site.Cartn_y'));
      const z = parseFloat(getCol('_atom_site.Cartn_z'));
      if (isNaN(x) || isNaN(y) || isNaN(z)) continue;

      const isHet = group === 'HETATM';
      const atomName = getCol('_atom_site.label_atom_id') || getCol('_atom_site.auth_atom_id') || 'C';
      const element = guessElementFromAtomName(atomName, getCol('_atom_site.type_symbol'));
      const chain = getCol('_atom_site.auth_asym_id') || getCol('_atom_site.label_asym_id') || 'A';
      const resSeq = parseInt(getCol('_atom_site.auth_seq_id') || getCol('_atom_site.label_seq_id'), 10) || 1;
      const serial = parseInt(getCol('_atom_site.id'), 10) || proteinAtoms.length + ligandAtoms.length + 1;
      const bFactor = parseFloat(getCol('_atom_site.B_iso_or_equiv')) || 25;

      const atom: Atom = {
        id: isHet ? ligandAtoms.length : proteinAtoms.length,
        serial,
        name: atomName,
        resName,
        chain,
        resSeq,
        x,
        y,
        z,
        element,
        bFactor,
        charge: 0,
        isHet,
        ss: 'loop',
      };
      if (isHet) ligandAtoms.push(atom);
      else proteinAtoms.push(atom);
    }
  }

  let receptor: MolecularModel | null = null;
  let ligand: MolecularModel | null = null;

  if (proteinAtoms.length > 0) {
    const { residues, chains } = buildResiduesAndSS(proteinAtoms);
    receptor = {
      id: `#${baseModelIndex}`,
      name,
      pdbId,
      kind: 'receptor',
      visible: true,
      atoms: proteinAtoms,
      bonds: inferBonds(proteinAtoms),
      residues,
      chains,
      representation: defaultReceptorRep(),
      atomColorOverrides: {},
      sourceFormat: 'cif',
    };
  }

  if (ligandAtoms.length > 0) {
    const { residues, chains } = buildResiduesAndSS(ligandAtoms);
    ligand = {
      id: `#${receptor ? baseModelIndex + 1 : baseModelIndex}`,
      name: `${ligandAtoms[0].resName} Ligand`,
      pdbId,
      kind: 'ligand',
      visible: true,
      atoms: ligandAtoms,
      bonds: inferBonds(ligandAtoms),
      residues,
      chains,
      representation: defaultLigandRep(),
      atomColorOverrides: {},
      sourceFormat: 'cif',
    };
  }

  return { receptor, ligand };
}

/**
 * Parse MDL SDF / MOL V2000 file into a small molecule MolecularModel
 */
export function parseSDF(
  sdfText: string,
  name: string,
  modelId: string
): MolecularModel | null {
  const lines = sdfText.split(/\r?\n/);
  if (lines.length < 5) return null;

  const title = lines[0].trim() || name;
  const countsLine = lines[3];
  const atomCount = parseInt(countsLine.slice(0, 3).trim(), 10);
  const bondCount = parseInt(countsLine.slice(3, 6).trim(), 10);
  if (isNaN(atomCount) || atomCount <= 0) return null;

  const atoms: Atom[] = [];
  const bonds: Bond[] = [];
  const resName = title.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'LIG';

  for (let i = 0; i < atomCount; i++) {
    const line = lines[4 + i];
    if (!line) break;
    const x = parseFloat(line.slice(0, 10).trim());
    const y = parseFloat(line.slice(10, 20).trim());
    const z = parseFloat(line.slice(20, 30).trim());
    const element = line.slice(31, 34).trim().toUpperCase() || 'C';
    if (isNaN(x) || isNaN(y) || isNaN(z)) continue;

    atoms.push({
      id: i,
      serial: i + 1,
      name: `${element}${i + 1}`,
      resName,
      chain: 'L',
      resSeq: 1,
      x,
      y,
      z,
      element,
      bFactor: 18.0,
      charge: 0,
      isHet: true,
      ss: 'loop',
    });
  }

  for (let j = 0; j < bondCount; j++) {
    const line = lines[4 + atomCount + j];
    if (!line) break;
    const a = parseInt(line.slice(0, 3).trim(), 10) - 1;
    const b = parseInt(line.slice(3, 6).trim(), 10) - 1;
    const orderRaw = parseInt(line.slice(6, 9).trim(), 10) || 1;
    const order = (orderRaw >= 3 ? 3 : orderRaw === 2 ? 2 : 1) as 1 | 2 | 3;
    if (a >= 0 && b >= 0 && a < atoms.length && b < atoms.length) {
      bonds.push({ a, b, order });
    }
  }

  const { residues, chains } = buildResiduesAndSS(atoms);
  return {
    id: modelId,
    name: title || name,
    kind: 'ligand',
    visible: true,
    atoms,
    bonds: bonds.length > 0 ? bonds : inferBonds(atoms),
    residues,
    chains,
    representation: defaultLigandRep(),
    atomColorOverrides: {},
    sourceFormat: 'sdf',
  };
}

/**
 * Export a MolecularModel to PDB or PDBQT string
 */
export function exportModelToPDB(model: MolecularModel, asPdbqt = false): string {
  const lines: string[] = [];
  lines.push(`REMARK   Generated by StrucBench (${model.id} ${model.name})`);
  if (model.metrics) {
    lines.push(
      `REMARK   VINA RESULT: ${model.metrics.vinaAffinity.toFixed(2)} kcal/mol  RMSD: ${model.metrics.rmsd.toFixed(2)} A`
    );
  }
  if (asPdbqt && model.kind !== 'receptor') {
    lines.push('ROOT');
  }

  for (const a of model.atoms) {
    const rec = (a.isHet ? 'HETATM' : 'ATOM').padEnd(6, ' ');
    const serial = String(a.serial).padStart(5, ' ');
    const name = (a.name.length < 4 ? ` ${a.name}` : a.name).padEnd(4, ' ').slice(0, 4);
    const resName = a.resName.padStart(3, ' ').slice(0, 3);
    const chain = (a.chain || 'A').slice(0, 1);
    const resSeq = String(a.resSeq).padStart(4, ' ');
    const x = a.x.toFixed(3).padStart(8, ' ');
    const y = a.y.toFixed(3).padStart(8, ' ');
    const z = a.z.toFixed(3).padStart(8, ' ');
    const occ = '  1.00';
    const bf = a.bFactor.toFixed(2).padStart(6, ' ');
    if (asPdbqt) {
      const q = (a.charge || 0).toFixed(3).padStart(10, ' ');
      const adType = a.element === 'C' ? ' A' : a.element === 'O' ? 'OA' : a.element === 'N' ? 'NA' : a.element.padStart(2, ' ');
      lines.push(`${rec}${serial} ${name} ${resName} ${chain}${resSeq}    ${x}${y}${z}${occ}${bf}${q} ${adType}`);
    } else {
      const el = a.element.padStart(2, ' ');
      lines.push(`${rec}${serial} ${name} ${resName} ${chain}${resSeq}    ${x}${y}${z}${occ}${bf}          ${el}`);
    }
  }

  if (asPdbqt && model.kind !== 'receptor') {
    lines.push('ENDROOT');
    const rotCount = model.bonds.filter((b) => b.isRotatable).length;
    lines.push(`TORSDOF ${rotCount}`);
  } else {
    lines.push('END');
  }
  return lines.join('\n');
}
