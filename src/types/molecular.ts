export type SecondaryStructure = 'helix' | 'sheet' | 'loop';

export type RepresentationType = 'cartoon' | 'sticks' | 'spheres' | 'surface';

export type ColorScheme =
  | 'chain'
  | 'ss'
  | 'element'
  | 'bfactor'
  | 'hydrophobicity'
  | 'custom';

export type ViewportTheme = 'obsidian' | 'clinical' | 'publication';

export type InspectorTab = 'showcase' | 'ligand' | 'represent' | 'docking' | 'analyze' | 'file';

export interface Atom {
  id: number; // global unique atom index within model
  serial: number;
  name: string; // e.g., CA, N, C, O, ND1
  resName: string; // e.g., HIS, LYS, CEL
  chain: string; // e.g., A, B
  resSeq: number;
  x: number;
  y: number;
  z: number;
  element: string; // C, N, O, S, P, F, Cl, H, etc.
  bFactor: number;
  charge: number;
  isHet: boolean;
  ss: SecondaryStructure;
}

export interface Bond {
  a: number; // atom index in model.atoms
  b: number; // atom index in model.atoms
  order: 1 | 2 | 3;
  isRotatable?: boolean;
}

export interface ResidueInfo {
  chain: string;
  resSeq: number;
  resName: string;
  ss: SecondaryStructure;
  isHet: boolean;
  atomIndices: number[];
  caIndex?: number;
  oIndex?: number;
}

export interface RepresentationSettings {
  cartoon: boolean;
  sticks: boolean;
  spheres: boolean;
  surface: boolean;
  surfaceOpacity: number;
  surfaceColorMode: 'electrostatic' | 'chain' | 'hydrophobicity';
  colorScheme: ColorScheme;
  customColor?: string;
}

export interface DockingPoseMetrics {
  rank: number;
  vinaAffinity: number; // kcal/mol
  pKd?: number;
  lddt?: number;
  rmsd: number; // Angstroms
  hBondCount: number;
  clashCount: number;
  buriedSasa: number; // A^2
  rotatableBonds: number;
  tier: 'webina' | 'dynamicbind';
}

export interface MolecularModel {
  id: string; // e.g. "#0", "#1", "#2", "#2.1"
  parentId?: string;
  name: string;
  pdbId?: string;
  kind: 'receptor' | 'ligand' | 'ensemble' | 'pose';
  visible: boolean;
  atoms: Atom[];
  bonds: Bond[];
  residues: ResidueInfo[];
  chains: string[];
  representation: RepresentationSettings;
  atomColorOverrides: Record<number, string>; // atomIndex -> hex color
  metrics?: DockingPoseMetrics;
  smiles?: string;
  pdbqt?: string;
  sourceFormat: 'pdb' | 'cif' | 'sdf' | 'smiles' | 'pdbqt' | 'benchmark';
}

export interface DockingBox {
  visible: boolean;
  center: [number, number, number];
  size: [number, number, number];
}

export interface HydrogenBond {
  id: string;
  modelA: string;
  atomA: Atom;
  modelB: string;
  atomB: Atom;
  distance: number; // Angstroms
  angle: number; // Degrees (estimated)
  type: 'hbond' | 'salt-bridge';
}

export interface StericClash {
  id: string;
  modelA: string;
  atomA: Atom;
  modelB: string;
  atomB: Atom;
  distance: number;
  overlap: number; // Angstroms
}

export interface InteractionSummary {
  hbonds: HydrogenBond[];
  clashes: StericClash[];
  buriedSasa: number;
  hydrophobicContacts: number;
  vinaScore: number;
}

export type DockingPhase = 'apo' | 'approach' | 'shift' | 'holo';

export interface TrajectoryFrame {
  step: number;
  label: string;
  phase: DockingPhase;
  progress: number; // 0..1
  receptorCoords: Float32Array; // [x,y,z, ...] for receptor atoms
  ligandCoords: Float32Array; // [x,y,z, ...] for ligand atoms
  pocketRmsd: number; // Angstroms from apo
  pocketVolumeDelta: number; // A^3 change
  strainEnergy: number; // kcal/mol internal reorganization energy
  affinityEstimate: number; // kcal/mol
  lddt: number;
}

export interface MorphTrajectory {
  id: string;
  name: string;
  receptorModelId: string;
  ligandModelId: string;
  changeType: 'pocket-expansion' | 'flap-closure' | 'loop-hinge' | 'sidechain-rotamer';
  approachPath: Array<[number, number, number]>;
  frames: TrajectoryFrame[];
  tier: 'dynamicbind' | 'morph';
}

export interface AtomLabel {
  id: string;
  modelId: string;
  atomIndex: number;
  text: string;
  position: [number, number, number];
}

export interface HoverAtomInfo {
  modelId: string;
  modelName: string;
  atom: Atom;
  screenX: number;
  screenY: number;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'command' | 'success' | 'warning' | 'error';
  text: string;
  detail?: string;
}

export interface RenderOptions {
  theme: ViewportTheme;
  depthCueing: boolean;
  silhouette: boolean;
  ambientOcclusion: boolean;
  showHbonds: boolean;
  showClashes: boolean;
}
