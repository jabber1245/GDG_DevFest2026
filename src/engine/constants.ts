export const VDW_RADII: Record<string, number> = {
  H: 1.2,
  C: 1.7,
  N: 1.55,
  O: 1.52,
  F: 1.47,
  P: 1.8,
  S: 1.8,
  CL: 1.75,
  BR: 1.85,
  I: 1.98,
  ZN: 1.39,
  MG: 1.73,
  FE: 1.52,
  CA: 2.31,
  NA: 2.27,
  K: 2.75,
};

export const COVALENT_RADII: Record<string, number> = {
  H: 0.31,
  C: 0.76,
  N: 0.71,
  O: 0.66,
  F: 0.57,
  P: 1.07,
  S: 1.05,
  CL: 1.02,
  BR: 1.2,
  I: 1.39,
  ZN: 1.22,
  FE: 1.32,
  MG: 1.41,
};

export const CPK_COLORS: Record<string, string> = {
  C: '#94A3B8',
  N: '#3B82F6',
  O: '#EF4444',
  S: '#EAB308',
  P: '#F97316',
  F: '#22C55E',
  CL: '#16A34A',
  BR: '#A16207',
  I: '#7E22CE',
  H: '#E2E8F0',
  ZN: '#64748B',
  FE: '#EA580C',
  MG: '#10B981',
};

export const LIGAND_CARBON_COLOR = '#14B8A6'; // Distinct teal-emerald carbon for ligands

export const CHAIN_PALETTE = [
  '#38BDF8', // Sky 400
  '#F59E0B', // Amber 500
  '#34D399', // Emerald 400
  '#FB7185', // Rose 400
  '#A78BFA', // Violet 400
  '#2DD4BF', // Teal 400
  '#F97316', // Orange 500
  '#60A5FA', // Blue 400
];

export const SS_COLORS: Record<string, string> = {
  helix: '#0EA5E9', // Clean cyan-blue alpha helices
  sheet: '#F59E0B', // Gold-amber beta strands
  loop: '#64748B', // Cool slate loops/coils
};

// Kyte-Doolittle hydropathy index (-4.5 hydrophilic to +4.5 hydrophobic)
export const HYDROPHOBICITY: Record<string, number> = {
  ILE: 4.5,
  VAL: 4.2,
  LEU: 3.8,
  PHE: 2.8,
  CYS: 2.5,
  MET: 1.9,
  ALA: 1.8,
  GLY: -0.4,
  THR: -0.7,
  SER: -0.8,
  TRP: -0.9,
  TYR: -1.3,
  PRO: -1.6,
  HIS: -3.2,
  GLU: -3.5,
  GLN: -3.5,
  ASP: -3.5,
  ASN: -3.5,
  LYS: -3.9,
  ARG: -4.5,
};

export const POLAR_RESIDUES = new Set([
  'ARG', 'ASN', 'ASP', 'CYS', 'GLN', 'GLU', 'HIS', 'LYS', 'SER', 'THR', 'TYR',
]);

export const HYDROPHOBIC_RESIDUES = new Set([
  'ALA', 'VAL', 'ILE', 'LEU', 'MET', 'PHE', 'TRP', 'PRO',
]);

export const POSITIVE_RESIDUES = new Set(['ARG', 'LYS', 'HIS']);
export const NEGATIVE_RESIDUES = new Set(['ASP', 'GLU']);

export const BACKBONE_ATOMS = new Set(['N', 'CA', 'C', 'O', 'OXT']);

export const NAMED_COLORS: Record<string, string> = {
  red: '#EF4444',
  crimson: '#DC2626',
  orange: '#F97316',
  amber: '#F59E0B',
  gold: '#EAB308',
  yellow: '#FACC15',
  lime: '#84CC16',
  green: '#22C55E',
  emerald: '#10B981',
  teal: '#14B8A6',
  cyan: '#06B6D4',
  sky: '#0EA5E9',
  blue: '#3B82F6',
  cobalt: '#2563EB',
  indigo: '#6366F1',
  violet: '#8B5CF6',
  purple: '#A855F7',
  magenta: '#EC4899',
  pink: '#F472B6',
  rose: '#F43F5E',
  white: '#F8FAFC',
  silver: '#CBD5E1',
  gray: '#94A3B8',
  slate: '#64748B',
  black: '#1E293B',
  coral: '#FB7185',
  cornflower: '#6495ED',
  tan: '#D2B48C',
};

export function getElementRadius(element: string): number {
  return VDW_RADII[element.toUpperCase()] ?? 1.7;
}

export function getCovalentRadius(element: string): number {
  return COVALENT_RADII[element.toUpperCase()] ?? 0.77;
}

export function getElementColor(element: string, isLigand = false): string {
  const el = element.toUpperCase();
  if (el === 'C' && isLigand) return LIGAND_CARBON_COLOR;
  return CPK_COLORS[el] ?? '#94A3B8';
}

export function lerpHexColor(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const a = parseInt(hexA.replace('#', ''), 16);
  const b = parseInt(hexB.replace('#', ''), 16);
  const rA = (a >> 16) & 255;
  const gA = (a >> 8) & 255;
  const bA = a & 255;
  const rB = (b >> 16) & 255;
  const gB = (b >> 8) & 255;
  const bB = b & 255;
  const r = Math.round(rA + (rB - rA) * clamped);
  const g = Math.round(gA + (gB - gA) * clamped);
  const bl = Math.round(bA + (bB - bA) * clamped);
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1)}`;
}

export function bFactorToColor(bFactor: number, minB = 10, maxB = 75): string {
  const t = Math.max(0, Math.min(1, (bFactor - minB) / Math.max(1, maxB - minB)));
  if (t < 0.5) {
    return lerpHexColor('#2563EB', '#E2E8F0', t * 2);
  }
  return lerpHexColor('#E2E8F0', '#EF4444', (t - 0.5) * 2);
}

export function hydrophobicityToColor(resName: string): string {
  const val = HYDROPHOBICITY[resName.toUpperCase()] ?? 0;
  const t = (val + 4.5) / 9.0; // 0 = hydrophilic, 1 = hydrophobic
  if (t < 0.5) {
    return lerpHexColor('#06B6D4', '#E2E8F0', t * 2);
  }
  return lerpHexColor('#E2E8F0', '#F59E0B', (t - 0.5) * 2);
}
