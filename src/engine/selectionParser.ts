import { Atom, MolecularModel } from '../types/molecular';
import { BACKBONE_ATOMS, HYDROPHOBIC_RESIDUES, POLAR_RESIDUES } from './constants';

export interface AtomRef {
  modelId: string;
  atomIndex: number;
}

export type SelectionMap = Map<string, Set<number>>; // modelId -> Set<atomIndex>

interface Token {
  type: 'TERM' | 'AND' | 'OR' | 'NOT' | 'LPAREN' | 'RPAREN' | 'ZONE_LT' | 'ZONE_GT' | 'NUMBER';
  value: string;
}

function tokenize(query: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const s = query.trim();

  while (i < s.length) {
    if (/\s/.test(s[i])) {
      i++;
      continue;
    }
    if (s[i] === '&') {
      tokens.push({ type: 'AND', value: '&' });
      i++;
      continue;
    }
    if (s[i] === '|') {
      tokens.push({ type: 'OR', value: '|' });
      i++;
      continue;
    }
    if (s[i] === '~' || s[i] === '!') {
      tokens.push({ type: 'NOT', value: s[i] });
      i++;
      continue;
    }
    if (s[i] === '(') {
      tokens.push({ type: 'LPAREN', value: '(' });
      i++;
      continue;
    }
    if (s[i] === ')') {
      tokens.push({ type: 'RPAREN', value: ')' });
      i++;
      continue;
    }
    // Spatial proximity zone operators :< or :>
    if (s.slice(i, i + 2) === ':<') {
      tokens.push({ type: 'ZONE_LT', value: ':<' });
      i += 2;
      continue;
    }
    if (s.slice(i, i + 2) === ':>') {
      tokens.push({ type: 'ZONE_GT', value: ':>' });
      i += 2;
      continue;
    }
    // Standalone number (for zone distance)
    if (/[0-9.]/.test(s[i]) && tokens.length > 0 && (tokens[tokens.length - 1].type === 'ZONE_LT' || tokens[tokens.length - 1].type === 'ZONE_GT')) {
      let start = i;
      while (i < s.length && /[0-9.]/.test(s[i])) i++;
      tokens.push({ type: 'NUMBER', value: s.slice(start, i) });
      continue;
    }

    // Read a full Chimera atom spec term (e.g. #0/A:1-50,HIS@CA,N or keyword like ligand)
    let start = i;
    while (
      i < s.length &&
      !/[\s&|()~]/.test(s[i]) &&
      s.slice(i, i + 2) !== ':<' &&
      s.slice(i, i + 2) !== ':>'
    ) {
      i++;
    }
    const word = s.slice(start, i);
    const upper = word.toUpperCase();
    if (upper === 'AND') tokens.push({ type: 'AND', value: '&' });
    else if (upper === 'OR') tokens.push({ type: 'OR', value: '|' });
    else if (upper === 'NOT') tokens.push({ type: 'NOT', value: '~' });
    else tokens.push({ type: 'TERM', value: word });
  }

  return tokens;
}

function emptySelection(models: MolecularModel[]): SelectionMap {
  const m: SelectionMap = new Map();
  for (const mod of models) m.set(mod.id, new Set());
  return m;
}

function fullSelection(models: MolecularModel[]): SelectionMap {
  const m: SelectionMap = new Map();
  for (const mod of models) {
    const s = new Set<number>();
    for (let i = 0; i < mod.atoms.length; i++) s.add(i);
    m.set(mod.id, s);
  }
  return m;
}

function intersect(a: SelectionMap, b: SelectionMap): SelectionMap {
  const out: SelectionMap = new Map();
  for (const [id, setA] of a.entries()) {
    const setB = b.get(id);
    const res = new Set<number>();
    if (setB) {
      for (const idx of setA) {
        if (setB.has(idx)) res.add(idx);
      }
    }
    out.set(id, res);
  }
  return out;
}

function union(a: SelectionMap, b: SelectionMap): SelectionMap {
  const out: SelectionMap = new Map();
  for (const [id, setA] of a.entries()) {
    const res = new Set<number>(setA);
    const setB = b.get(id);
    if (setB) {
      for (const idx of setB) res.add(idx);
    }
    out.set(id, res);
  }
  return out;
}

function negate(a: SelectionMap, models: MolecularModel[]): SelectionMap {
  const out: SelectionMap = new Map();
  for (const mod of models) {
    const setA = a.get(mod.id) ?? new Set();
    const res = new Set<number>();
    for (let i = 0; i < mod.atoms.length; i++) {
      if (!setA.has(i)) res.add(i);
    }
    out.set(mod.id, res);
  }
  return out;
}

function evaluateZone(
  target: SelectionMap,
  radius: number,
  inside: boolean,
  models: MolecularModel[]
): SelectionMap {
  const targetCoords: Array<[number, number, number]> = [];
  for (const mod of models) {
    const set = target.get(mod.id);
    if (!set || set.size === 0) continue;
    for (const idx of set) {
      const a = mod.atoms[idx];
      if (a) targetCoords.push([a.x, a.y, a.z]);
    }
  }

  const out = emptySelection(models);
  if (targetCoords.length === 0) return out;
  const rSq = radius * radius;

  for (const mod of models) {
    const res = out.get(mod.id)!;
    for (let i = 0; i < mod.atoms.length; i++) {
      const a = mod.atoms[i];
      let within = false;
      for (let t = 0; t < targetCoords.length; t++) {
        const dx = a.x - targetCoords[t][0];
        const dy = a.y - targetCoords[t][1];
        const dz = a.z - targetCoords[t][2];
        if (dx * dx + dy * dy + dz * dz <= rSq) {
          within = true;
          break;
        }
      }
      if (inside ? within : !within) {
        res.add(i);
      }
    }
  }
  return out;
}

function matchModelSpec(modelId: string, spec: string): boolean {
  const cleanId = modelId.replace(/^#/, '');
  const parts = spec.split(',').map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    if (part.includes('-')) {
      const [loStr, hiStr] = part.split('-');
      // Support sub-model ranges like 1.1-5 or 2.1-2.5
      if (loStr.includes('.')) {
        const [root, loSub] = loStr.split('.');
        const hiSub = hiStr.includes('.') ? hiStr.split('.')[1] : hiStr;
        if (cleanId.startsWith(`${root}.`)) {
          const subNum = parseInt(cleanId.split('.')[1], 10);
          if (subNum >= parseInt(loSub, 10) && subNum <= parseInt(hiSub, 10)) return true;
        }
      } else {
        const rootNum = parseInt(cleanId.split('.')[0], 10);
        if (rootNum >= parseInt(loStr, 10) && rootNum <= parseInt(hiStr, 10)) return true;
      }
    } else {
      if (cleanId === part || cleanId.startsWith(`${part}.`)) return true;
    }
  }
  return false;
}

function matchChainSpec(chain: string, spec: string): boolean {
  const inverted = spec.startsWith('!');
  const raw = inverted ? spec.slice(1) : spec;
  const targets = raw.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean);
  const hit = targets.includes(chain.toUpperCase());
  return inverted ? !hit : hit;
}

function matchResidueSpec(atom: Atom, spec: string): boolean {
  const parts = spec.split(',').map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    if (/^\d+-\d+$/.test(part)) {
      const [lo, hi] = part.split('-').map((n) => parseInt(n, 10));
      if (atom.resSeq >= lo && atom.resSeq <= hi) return true;
    } else if (/^\d+$/.test(part)) {
      if (atom.resSeq === parseInt(part, 10)) return true;
    } else {
      if (atom.resName.toUpperCase() === part.toUpperCase()) return true;
    }
  }
  return false;
}

function matchAtomSpec(atom: Atom, spec: string): boolean {
  const parts = spec.split(',').map((p) => p.trim().toUpperCase()).filter(Boolean);
  const name = atom.name.toUpperCase();
  const el = atom.element.toUpperCase();
  for (const part of parts) {
    if (part.endsWith('*')) {
      const prefix = part.slice(0, -1);
      if (name.startsWith(prefix) || el.startsWith(prefix)) return true;
    } else if (name === part || el === part) {
      return true;
    }
  }
  return false;
}

function evaluateTerm(
  term: string,
  models: MolecularModel[],
  currentSelection?: SelectionMap
): SelectionMap {
  const lower = term.toLowerCase();

  // Built-in Chimera keywords
  if (lower === 'all' || lower === '*') return fullSelection(models);
  if (lower === 'selected' || lower === 'sel') {
    return currentSelection ? new Map(currentSelection) : emptySelection(models);
  }

  const out = emptySelection(models);

  const keywordPredicates: Record<string, (mod: MolecularModel, a: Atom) => boolean> = {
    ligand: (m, a) => m.kind === 'ligand' || m.kind === 'pose' || a.isHet,
    protein: (m, a) => m.kind === 'receptor' && !a.isHet,
    receptor: (m, a) => m.kind === 'receptor' && !a.isHet,
    backbone: (_m, a) => !a.isHet && BACKBONE_ATOMS.has(a.name.toUpperCase()),
    sidechain: (_m, a) => !a.isHet && !BACKBONE_ATOMS.has(a.name.toUpperCase()),
    helix: (_m, a) => !a.isHet && a.ss === 'helix',
    sheet: (_m, a) => !a.isHet && a.ss === 'sheet',
    strand: (_m, a) => !a.isHet && a.ss === 'sheet',
    loop: (_m, a) => !a.isHet && a.ss === 'loop',
    coil: (_m, a) => !a.isHet && a.ss === 'loop',
    polar: (_m, a) => POLAR_RESIDUES.has(a.resName.toUpperCase()),
    hydrophobic: (_m, a) => HYDROPHOBIC_RESIDUES.has(a.resName.toUpperCase()),
  };

  if (keywordPredicates[lower]) {
    const pred = keywordPredicates[lower];
    for (const mod of models) {
      const set = out.get(mod.id)!;
      for (let i = 0; i < mod.atoms.length; i++) {
        if (pred(mod, mod.atoms[i])) set.add(i);
      }
    }
    return out;
  }

  // Parse hierarchical Chimera specifier: [#model][/chain][:residue][@atom]
  let modelSpec = '';
  let chainSpec = '';
  let resSpec = '';
  let atomSpec = '';

  const regex = /(#[^/:@]+)|(\/[^:@]+)|(:[^@]+)|(@.+)/g;
  let match: RegExpExecArray | null;
  let matchedAny = false;
  while ((match = regex.exec(term)) !== null) {
    matchedAny = true;
    if (match[1]) modelSpec = match[1].slice(1);
    else if (match[2]) chainSpec = match[2].slice(1);
    else if (match[3]) resSpec = match[3].slice(1);
    else if (match[4]) atomSpec = match[4].slice(1);
  }

  if (!matchedAny) {
    // Allow bare residue name like "HIS"
    resSpec = term;
  }

  for (const mod of models) {
    if (modelSpec && !matchModelSpec(mod.id, modelSpec)) continue;
    const set = out.get(mod.id)!;
    for (let i = 0; i < mod.atoms.length; i++) {
      const a = mod.atoms[i];
      if (chainSpec && !matchChainSpec(a.chain, chainSpec)) continue;
      if (resSpec && !matchResidueSpec(a, resSpec)) continue;
      if (atomSpec && !matchAtomSpec(a, atomSpec)) continue;
      set.add(i);
    }
  }

  return out;
}

/**
 * Compile and evaluate a Chimera selection algebra expression across all loaded models.
 * Examples:
 *   #0/A:HIS,CYS & ligand :< 5.0
 *   /A:1-50@CA
 *   helix | sheet
 *   protein & ~backbone
 */
export function evaluateSelectionQuery(
  query: string,
  models: MolecularModel[],
  currentSelection?: SelectionMap
): { selection: SelectionMap; atomCount: number; residueCount: number } {
  const trimmed = query.trim();
  if (!trimmed) {
    return { selection: emptySelection(models), atomCount: 0, residueCount: 0 };
  }

  const tokens = tokenize(trimmed);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseOr(): SelectionMap {
    let left = parseAnd();
    while (peek()?.type === 'OR') {
      consume();
      const right = parseAnd();
      left = union(left, right);
    }
    return left;
  }

  function parseAnd(): SelectionMap {
    let left = parseZone();
    while (peek()?.type === 'AND') {
      consume();
      const right = parseZone();
      left = intersect(left, right);
    }
    return left;
  }

  function parseZone(): SelectionMap {
    let left = parseUnary();
    while (peek()?.type === 'ZONE_LT' || peek()?.type === 'ZONE_GT') {
      const op = consume();
      const numTok = peek();
      const dist = numTok ? parseFloat(consume().value) : 5.0;
      left = evaluateZone(left, isNaN(dist) ? 5.0 : dist, op.type === 'ZONE_LT', models);
    }
    return left;
  }

  function parseUnary(): SelectionMap {
    if (peek()?.type === 'NOT') {
      consume();
      return negate(parseUnary(), models);
    }
    return parsePrimary();
  }

  function parsePrimary(): SelectionMap {
    const tok = peek();
    if (!tok) return emptySelection(models);
    if (tok.type === 'LPAREN') {
      consume();
      const inner = parseOr();
      if (peek()?.type === 'RPAREN') consume();
      return inner;
    }
    if (tok.type === 'TERM') {
      consume();
      return evaluateTerm(tok.value, models, currentSelection);
    }
    consume();
    return emptySelection(models);
  }

  const selection = parseOr();
  let atomCount = 0;
  const residueKeys = new Set<string>();
  for (const mod of models) {
    const set = selection.get(mod.id);
    if (!set) continue;
    atomCount += set.size;
    for (const idx of set) {
      const a = mod.atoms[idx];
      if (a) residueKeys.add(`${mod.id}:${a.chain}:${a.resSeq}`);
    }
  }

  return { selection, atomCount, residueCount: residueKeys.size };
}
