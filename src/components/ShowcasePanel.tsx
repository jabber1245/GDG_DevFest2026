import React from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  DockingPhase,
  InteractionSummary,
  MolecularModel,
  MorphTrajectory,
} from '../types/molecular';
import { BENCHMARK_COMPLEXES } from '../engine/benchmarkStructures';
import { BindingPredictionResult } from '../engine/dockingEngine';

interface ShowcasePanelProps {
  receptor: MolecularModel | null;
  ligand: MolecularModel | null;
  trajectory: MorphTrajectory | null;
  frameIndex: number;
  isPlaying: boolean;
  interactions: InteractionSummary;
  prediction: BindingPredictionResult | null;
  surfaceVisible: boolean;
  autoOrbit: boolean;
  onTogglePlay: () => void;
  onReplay: () => void;
  onSeekPhase: (phase: DockingPhase) => void;
  onLoadShowcaseComplex: (pdbId: string) => void;
  onToggleSurface: () => void;
  onToggleAutoOrbit: () => void;
  onOpenPredictTab: () => void;
}

function formatKdFromDeltaG(deltaG: number): string {
  // DeltaG = RT ln(Kd) => Kd (M) = exp(deltaG / 0.5922) at 298 K
  if (deltaG >= -1.0) return '> 100 µM';
  const kdMolar = Math.exp(deltaG / 0.5922);
  const kdNm = kdMolar * 1e9;
  if (kdNm < 1) return `${(kdNm * 1000).toFixed(0)} pM`;
  if (kdNm < 1000) return `${kdNm.toFixed(1)} nM`;
  return `${(kdNm / 1000).toFixed(1)} µM`;
}

const PHASES: Array<{ id: DockingPhase; step: string; label: string }> = [
  { id: 'apo', step: '01', label: 'Apo' },
  { id: 'approach', step: '02', label: 'Approach' },
  { id: 'shift', step: '03', label: 'Shift' },
  { id: 'holo', step: '04', label: 'Holo' },
];

export const ShowcasePanel: React.FC<ShowcasePanelProps> = ({
  receptor,
  ligand,
  trajectory,
  frameIndex,
  isPlaying,
  interactions,
  prediction,
  surfaceVisible,
  autoOrbit,
  onTogglePlay,
  onReplay,
  onSeekPhase,
  onLoadShowcaseComplex,
  onToggleSurface,
  onToggleAutoOrbit,
  onOpenPredictTab,
}) => {
  const frames = trajectory?.frames ?? [];
  const frame = frames[Math.min(frameIndex, Math.max(0, frames.length - 1))];
  const phase: DockingPhase = frame?.phase ?? 'holo';
  const progress = frame?.progress ?? 1;

  const deltaG = frame?.affinityEstimate ?? -10.8;
  const kdLabel = formatKdFromDeltaG(deltaG);
  const rmsd = frame?.pocketRmsd ?? 0;
  const volDelta = frame?.pocketVolumeDelta ?? 0;
  const strain = frame?.strainEnergy ?? 0;
  const rotBonds = ligand?.bonds.filter((b) => b.isRotatable).length ?? 4;
  const entropyLoss = Number((rotBonds * 0.35 * progress).toFixed(2));

  const changeType = trajectory?.changeType ?? 'pocket-expansion';
  const mechanismLabel =
    changeType === 'flap-closure'
      ? 'β-Hairpin Flap Clamping'
      : changeType === 'loop-hinge'
        ? 'Activation Loop Hinge Swing'
        : changeType === 'sidechain-rotamer'
          ? 'Catalytic χ-Rotamer Reorientation'
          : 'Induced-Fit Pocket Expansion';

  // Build live SVG energy funnel curve across trajectory frames
  const svgW = 296;
  const svgH = 74;
  const padX = 10;
  const padY = 10;
  const minG = Math.min(-12.5, ...frames.map((f) => f.affinityEstimate));
  const maxG = Math.max(1.5, ...frames.map((f) => f.affinityEstimate));

  const mapX = (u: number) => padX + u * (svgW - padX * 2);
  const mapY = (g: number) =>
    padY + ((maxG - g) / Math.max(1, maxG - minG)) * (svgH - padY * 2);

  const curvePath =
    frames.length > 1
      ? frames
          .map((f, i) => `${i === 0 ? 'M' : 'L'} ${mapX(f.progress).toFixed(1)} ${mapY(f.affinityEstimate).toFixed(1)}`)
          .join(' ')
      : `M ${padX} 24 Q 110 10, ${svgW - padX} 62`;

  const dotX = mapX(progress);
  const dotY = mapY(deltaG);

  // Dynamic narrative explanation per docking phase
  const phaseNarrative =
    phase === 'apo'
      ? 'Unbound receptor adopts a relaxed Apo conformation with thermal loop fluctuations while the small molecule remains solvated outside the channel.'
      : phase === 'approach'
        ? 'Long-range electrostatic dipole steering guides the ligand into the binding funnel; initial desolvation raises the transition barrier slightly.'
        : phase === 'shift'
          ? `Induced-fit recognition triggers ${mechanismLabel.toLowerCase()} (RMSD ${rmsd.toFixed(2)} Å), rotating pocket sidechains to relieve steric clashes.`
          : 'Bound Holo complex stabilizes in the free-energy minimum as directional hydrogen bonds, salt bridges, and hydrophobic contacts lock the ligand in place.';

  const activeHbondResidues = Array.from(
    new Set(interactions.hbonds.map((h) => `${h.atomA.resName} ${h.atomA.resSeq}`))
  ).slice(0, 5);

  return (
    <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
      {/* Header + Primary Presentation Playback Controls */}
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-100 truncate">
              {receptor?.name || 'Macromolecular Complex'}
            </h2>
            <p className="text-xs text-slate-400 truncate mt-0.5">
              {ligand?.name || 'Small Molecule'} · {mechanismLabel}
            </p>
          </div>
          <span className="text-xs font-mono text-cyan-400 shrink-0">
            {Math.round(progress * 100)}%
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
            className="flex-1 py-2 px-3 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
          >
            {isPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                Pause Docking Clip
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                Play Docking Clip
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onReplay}
            className="py-2 px-2.5 rounded border border-slate-700 hover:border-slate-500 bg-[#0B0F19] text-slate-200 text-xs flex items-center gap-1 transition-colors"
            title="Replay from Apo state"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Replay
          </button>
        </div>

        {/* 4-Stage Docking Stepper */}
        <div className="grid grid-cols-4 gap-1 bg-[#0B0F19] p-1 rounded border border-slate-800">
          {PHASES.map((p) => {
            const active = phase === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSeekPhase(p.id)}
                className={`py-1.5 px-1 rounded text-[11px] font-medium transition-colors text-center ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span className="font-mono text-[10px] opacity-70 mr-0.5">{p.step}</span>
                {p.label}
              </button>
            );
          })}
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">
          {phaseNarrative}
        </p>

        {/* Quick visual style toggles for presentation */}
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={onToggleSurface}
            className={`flex-1 py-1.5 px-2 rounded border text-[11px] font-medium transition-colors ${
              surfaceVisible
                ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200'
                : 'bg-[#0B0F19] border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            Electrostatic Surface
          </button>
          <button
            type="button"
            onClick={onToggleAutoOrbit}
            className={`flex-1 py-1.5 px-2 rounded border text-[11px] font-medium transition-colors ${
              autoOrbit
                ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200'
                : 'bg-[#0B0F19] border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            Cinematic Orbit
          </button>
        </div>
      </div>

      {/* Live Free-Energy Binding Funnel SVG */}
      <div className="border-t border-slate-800 pt-3 space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-200">Binding Free-Energy Funnel</span>
          <span className="font-mono text-amber-400 font-semibold">
            ΔG {deltaG.toFixed(1)} kcal/mol
          </span>
        </div>

        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full h-[74px] rounded border border-slate-800 bg-[#0B0F19] block"
        >
          {/* Baseline 0 kcal/mol reference */}
          <line
            x1={padX}
            y1={mapY(0)}
            x2={svgW - padX}
            y2={mapY(0)}
            stroke="#334155"
            strokeDasharray="3 3"
            strokeWidth={1}
          />
          {/* Area fill beneath curve */}
          <path
            d={`${curvePath} L ${svgW - padX} ${svgH} L ${padX} ${svgH} Z`}
            fill="rgba(6, 182, 212, 0.12)"
          />
          {/* Main free energy profile */}
          <path
            d={curvePath}
            fill="none"
            stroke="#22D3EE"
            strokeWidth={2}
            strokeLinecap="round"
          />
          {/* Vertical marker at current progress */}
          <line
            x1={dotX}
            y1={padY}
            x2={dotX}
            y2={svgH - padY}
            stroke="rgba(245, 158, 11, 0.45)"
            strokeWidth={1}
          />
          {/* Current state dot */}
          <circle
            cx={dotX}
            cy={dotY}
            r={4.5}
            fill="#F59E0B"
            stroke="#0A0D14"
            strokeWidth={1.5}
          />
          <text x={12} y={svgH - 5} fill="#64748B" fontSize="9" fontFamily="JetBrains Mono">
            Apo
          </text>
          <text x={svgW / 2 - 22} y={svgH - 5} fill="#64748B" fontSize="9" fontFamily="JetBrains Mono">
            Induced-Fit
          </text>
          <text x={svgW - 32} y={svgH - 5} fill="#64748B" fontSize="9" fontFamily="JetBrains Mono">
            Holo
          </text>
        </svg>
      </div>

      {/* Live Structural & Binding Parameters (2x2 Tabular Grid) */}
      <div className="grid grid-cols-2 gap-2">
        <div className="p-2.5 rounded border border-slate-800 bg-[#0B0F19]">
          <div className="text-[11px] text-slate-400">Predicted Affinity (Kd)</div>
          <div className="text-base font-mono font-semibold text-amber-300 mt-0.5">
            {kdLabel}
          </div>
          <div className="text-[10px] font-mono text-slate-500 mt-0.5">
            pKd {Math.max(0, -deltaG / 1.364).toFixed(2)} · lDDT {(frame?.lddt ?? 0.86).toFixed(2)}
          </div>
        </div>

        <div className="p-2.5 rounded border border-slate-800 bg-[#0B0F19]">
          <div className="text-[11px] text-slate-400">Conformational Shift</div>
          <div className="text-base font-mono font-semibold text-cyan-300 mt-0.5">
            {rmsd.toFixed(2)}
            <span className="text-xs text-slate-400 ml-1">Å RMSD</span>
          </div>
          <div className="text-[10px] font-mono text-slate-500 mt-0.5">
            Pocket Vol {volDelta >= 0 ? `+${volDelta}` : volDelta} Å³
          </div>
        </div>

        <div className="p-2.5 rounded border border-slate-800 bg-[#0B0F19]">
          <div className="text-[11px] text-slate-400">Buried Surface (bSASA)</div>
          <div className="text-base font-mono font-semibold text-slate-100 mt-0.5">
            {interactions.buriedSasa}
            <span className="text-xs text-slate-400 ml-1">Å²</span>
          </div>
          <div className="text-[10px] font-mono text-slate-500 mt-0.5">
            {interactions.hydrophobicContacts} hydrophobic contacts
          </div>
        </div>

        <div className="p-2.5 rounded border border-slate-800 bg-[#0B0F19]">
          <div className="text-[11px] text-slate-400">H-Bond / Salt Network</div>
          <div className="text-base font-mono font-semibold text-emerald-400 mt-0.5">
            {interactions.hbonds.length}
            <span className="text-xs text-slate-400 ml-1">bridges</span>
          </div>
          <div className="text-[10px] font-mono text-slate-500 mt-0.5">
            {interactions.clashes.length} steric clashes
          </div>
        </div>
      </div>

      {/* Intermolecular Effects (Ligand <-> Protein) */}
      <div className="border-t border-slate-800 pt-3 space-y-2">
        <h3 className="text-xs font-semibold text-slate-100">
          Intermolecular Effects (Ligand ↔ Protein)
        </h3>
        <div className="space-y-1.5 text-xs">
          <div className="flex items-start justify-between gap-2 py-1 border-b border-slate-800/60">
            <span className="text-slate-400">Polar H-Bond Lock</span>
            <span className="font-mono text-right text-cyan-300">
              {interactions.hbonds.length > 0
                ? `${interactions.hbonds.length} active (${activeHbondResidues.slice(0, 3).join(', ')})`
                : 'Forming during approach'}
            </span>
          </div>
          <div className="flex items-start justify-between gap-2 py-1 border-b border-slate-800/60">
            <span className="text-slate-400">Hydrophobic Desolvation</span>
            <span className="font-mono text-right text-slate-200">
              {interactions.buriedSasa > 180
                ? 'Strong core expulsion'
                : interactions.buriedSasa > 50
                  ? 'Partial water displacement'
                  : 'Solvent-exposed'}
            </span>
          </div>
          <div className="flex items-start justify-between gap-2 py-1">
            <span className="text-slate-400">Steric Complementarity</span>
            <span
              className={`font-mono text-right ${
                interactions.clashes.length > 2 ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              {interactions.clashes.length === 0
                ? 'Optimal vdW fit'
                : `${interactions.clashes.length} transient overlaps`}
            </span>
          </div>
        </div>
      </div>

      {/* Intramolecular Effects (Within Protein & Ligand) */}
      <div className="border-t border-slate-800 pt-3 space-y-2">
        <h3 className="text-xs font-semibold text-slate-100">
          Intramolecular Effects (Internal Strain & Fold)
        </h3>
        <div className="space-y-1.5 text-xs">
          <div className="flex items-start justify-between gap-2 py-1 border-b border-slate-800/60">
            <span className="text-slate-400">Backbone / Loop Motion</span>
            <span className="font-mono text-right text-slate-200">
              {changeType === 'flap-closure'
                ? 'Flap clamp (−β-B-factor)'
                : 'Helix-loop widening'}
            </span>
          </div>
          <div className="flex items-start justify-between gap-2 py-1 border-b border-slate-800/60">
            <span className="text-slate-400">Reorganization Strain</span>
            <span className="font-mono text-right text-amber-300">
              +{strain.toFixed(2)} kcal/mol
            </span>
          </div>
          <div className="flex items-start justify-between gap-2 py-1">
            <span className="text-slate-400">Ligand Entropy Penalty</span>
            <span className="font-mono text-right text-slate-200">
              {rotBonds} torsions (+{entropyLoss} kcal/mol)
            </span>
          </div>
        </div>
      </div>

      {/* Literature Summary Snippet if a Custom Molecule was Predicted */}
      {prediction && (
        <div className="border-t border-slate-800 pt-3 space-y-1">
          <div className="text-xs font-semibold text-cyan-300">
            Literature Note · {prediction.pocketName}
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            {prediction.conformationalChange.summary}
          </p>
        </div>
      )}

      {/* One-Click Demo Scenarios + Custom Molecule Shortcut */}
      <div className="border-t border-slate-800 pt-3 space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-200">Switch Demo Complex</h3>
          <button
            type="button"
            onClick={onOpenPredictTab}
            className="text-[11px] text-cyan-400 hover:text-cyan-300 flex items-center gap-1 transition-colors"
          >
            <Sparkles className="w-3 h-3" />
            Try Custom Drug
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {BENCHMARK_COMPLEXES.slice(0, 4).map((b) => {
            const active = receptor?.pdbId === b.pdbId;
            return (
              <button
                key={b.pdbId}
                type="button"
                onClick={() => onLoadShowcaseComplex(b.pdbId)}
                className={`px-2.5 py-1.5 rounded border text-left transition-colors ${
                  active
                    ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-100'
                    : 'bg-[#0B0F19] border-slate-800 hover:border-slate-600 text-slate-300'
                }`}
              >
                <div className="text-[11px] font-semibold truncate">{b.proteinClass}</div>
                <div className="text-[10px] font-mono text-slate-400 truncate">
                  {b.pdbId} · {b.ligandName}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
