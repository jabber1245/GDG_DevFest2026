import React, { useRef, useState } from 'react';
import {
  Box,
  Download,
  ExternalLink,
  Loader2,
  Play,
  Search,
  Sparkles,
  Tag,
  Upload,
} from 'lucide-react';
import {
  ColorScheme,
  DockingBox,
  InspectorTab,
  InteractionSummary,
  MolecularModel,
  RenderOptions,
  RepresentationSettings,
  ViewportTheme,
} from '../types/molecular';
import { BENCHMARK_COMPLEXES } from '../engine/benchmarkStructures';
import { LIGAND_PRESETS } from '../engine/chemoinformatics';
import { BindingPredictionResult } from '../engine/dockingEngine';
import { ChemicalSketcher } from './ChemicalSketcher';

interface InspectorTabsProps {
  activeTab: InspectorTab;
  models: MolecularModel[];
  activeModel: MolecularModel | null;
  renderOptions: RenderOptions;
  dockingBox: DockingBox;
  interactions: InteractionSummary;
  selectedAtomCount: number;
  selectedResidueCount: number;
  isBusy: boolean;
  busyStatus: string;
  busyProgress: number;
  prediction: BindingPredictionResult | null;
  predictionError: string | null;
  onLoadBenchmark: (pdbId: string) => void;
  onFetchPdb: (pdbId: string) => void;
  onUploadFile: (file: File) => void;
  onExportActive: (asPdbqt: boolean) => void;
  onUpdateRep: (patch: Partial<RepresentationSettings>) => void;
  onUpdateRenderOptions: (patch: Partial<RenderOptions>) => void;
  onPrepareSmiles: (smiles: string, name: string) => void;
  onResolveAndPredict: (moleculeQuery: string) => void;
  onUpdateDockingBox: (patch: Partial<DockingBox>) => void;
  onCenterBoxOnLigand: () => void;
  onCenterBoxOnSelection: () => void;
  onRunDocking: (tier: 'webina' | 'dynamicbind', exhaustiveness: number, numModes: number) => void;
  onSelectPose: (poseId: string) => void;
  onRunQuickCommand: (cmd: string) => void;
  onFocusInteraction: (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => void;
}

export const InspectorTabs: React.FC<InspectorTabsProps> = ({
  activeTab,
  models,
  activeModel,
  renderOptions,
  dockingBox,
  interactions,
  selectedAtomCount,
  selectedResidueCount,
  isBusy,
  busyStatus,
  busyProgress,
  prediction,
  predictionError,
  onLoadBenchmark,
  onFetchPdb,
  onUploadFile,
  onExportActive,
  onUpdateRep,
  onUpdateRenderOptions,
  onPrepareSmiles,
  onResolveAndPredict,
  onUpdateDockingBox,
  onCenterBoxOnLigand,
  onCenterBoxOnSelection,
  onRunDocking,
  onSelectPose,
  onRunQuickCommand,
  onFocusInteraction,
}) => {
  const [pdbInput, setPdbInput] = useState('');
  const [molQuery, setMolQuery] = useState('Ibuprofen');
  const [smilesInput, setSmilesInput] = useState('CC(=O)Oc1ccccc1C(=O)O');
  const [smilesName, setSmilesName] = useState('Aspirin');
  const [showSketcher, setShowSketcher] = useState(false);

  const [dockTier, setDockTier] = useState<'webina' | 'dynamicbind'>('webina');
  const [exhaustiveness, setExhaustiveness] = useState(8);
  const [numModes, setNumModes] = useState(5);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const poses = models.filter((m) => m.kind === 'pose');

  return (
    <section className="flex-1 overflow-y-auto px-3.5 py-3 space-y-4">
      {/* Progress indicator when docking / fetching / predicting */}
      {isBusy && (
        <div className="p-2.5 rounded border border-cyan-500/40 bg-cyan-500/10 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs text-cyan-200">
            <span className="flex items-center gap-1.5 truncate">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span className="truncate">{busyStatus || 'Processing...'}</span>
            </span>
            {busyProgress > 0 && (
              <span className="font-mono text-[11px] shrink-0">{busyProgress}%</span>
            )}
          </div>
          {busyProgress > 0 && (
            <div className="h-1 bg-slate-800 rounded overflow-hidden">
              <div
                className="h-full bg-cyan-400 transition-all duration-150"
                style={{ width: `${Math.min(100, busyProgress)}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 1: FILE & STRUCTURES ==================== */}
      {activeTab === 'file' && (
        <div className="space-y-4">
          <div>
            <h3 className="text-xs font-semibold text-slate-200 mb-2">
              Fetch from RCSB PDB
            </h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (pdbInput.trim()) onFetchPdb(pdbInput.trim());
              }}
              className="flex gap-1.5"
            >
              <input
                type="text"
                maxLength={4}
                value={pdbInput}
                onChange={(e) => setPdbInput(e.target.value.toUpperCase())}
                placeholder="4-char ID (e.g. 1CRN, 4HHB)"
                className="flex-1 bg-[#0A0D14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500"
              />
              <button
                type="submit"
                disabled={isBusy || pdbInput.trim().length !== 4}
                className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
              >
                Fetch
              </button>
            </form>
          </div>

          <div className="border-t border-slate-800 pt-3">
            <h3 className="text-xs font-semibold text-slate-200 mb-2">
              Clinical Benchmark Complexes
            </h3>
            <div className="space-y-1.5">
              {BENCHMARK_COMPLEXES.map((b) => (
                <button
                  key={b.pdbId}
                  type="button"
                  onClick={() => onLoadBenchmark(b.pdbId)}
                  className="w-full text-left px-2.5 py-2 rounded border border-slate-800 hover:border-cyan-500/50 bg-[#0B0F19] hover:bg-slate-800/50 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-100 truncate">
                      <span className="font-mono text-cyan-400 mr-1.5">{b.pdbId}</span>
                      {b.proteinClass}
                    </span>
                    <span className="text-[11px] font-mono text-amber-400 shrink-0">
                      {b.nativeAffinity.toFixed(1)} kcal/mol
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                    {b.ligandName} · {b.resolution} · RMSD {b.nativeRmsd} Å
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-slate-800 pt-3 space-y-2">
            <h3 className="text-xs font-semibold text-slate-200">
              Local Coordinate Files
            </h3>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdb,.cif,.mmcif,.sdf,.mol,.pdbqt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadFile(f);
                e.target.value = '';
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-2 rounded border border-slate-700 hover:border-slate-500 bg-[#0B0F19] text-xs text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-cyan-400" />
                Open File
              </button>
              <button
                type="button"
                disabled={!activeModel}
                onClick={() => onExportActive(activeModel?.kind !== 'receptor')}
                className="px-2.5 py-2 rounded border border-slate-700 hover:border-slate-500 disabled:opacity-40 bg-[#0B0F19] text-xs text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-slate-400" />
                Export {activeModel?.kind === 'receptor' ? 'PDB' : 'PDBQT'}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Supports PDB, mmCIF, SDF, MOL, and AutoDock PDBQT formats.
            </p>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: REPRESENTATIONS & SHADING ==================== */}
      {activeTab === 'represent' && (
        <div className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-slate-200">
                Active Model Style
              </h3>
              <span className="text-[11px] font-mono text-cyan-400">
                {activeModel ? `${activeModel.id} ${activeModel.name}` : 'None'}
              </span>
            </div>

            {activeModel ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['cartoon', 'Cartoon Ribbon'],
                      ['sticks', 'Ball & Stick'],
                      ['spheres', 'VDW Spheres'],
                      ['surface', 'SES Surface'],
                    ] as const
                  ).map(([key, label]) => {
                    const on = activeModel.representation[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => onUpdateRep({ [key]: !on })}
                        className={`px-2.5 py-1.5 rounded text-xs font-medium border transition-colors ${
                          on
                            ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-200'
                            : 'bg-[#0B0F19] border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                {activeModel.representation.surface && (
                  <div className="p-2.5 rounded border border-slate-800 bg-[#0B0F19] space-y-2.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Surface Opacity</span>
                      <span className="font-mono text-slate-200">
                        {Math.round(activeModel.representation.surfaceOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.12}
                      max={1}
                      step={0.04}
                      value={activeModel.representation.surfaceOpacity}
                      onChange={(e) =>
                        onUpdateRep({ surfaceOpacity: Number(e.target.value) })
                      }
                      className="lab-slider w-full"
                    />
                    <div className="grid grid-cols-3 gap-1">
                      {(['electrostatic', 'hydrophobicity', 'chain'] as const).map(
                        (mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => onUpdateRep({ surfaceColorMode: mode })}
                            className={`px-1.5 py-1 text-[11px] rounded capitalize transition-colors ${
                              activeModel.representation.surfaceColorMode === mode
                                ? 'bg-slate-700 text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {mode === 'hydrophobicity' ? 'Hydrophob.' : mode}
                          </button>
                        )
                      )}
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1.5">
                    Color Scheme
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['ss', '2° Struct'],
                        ['chain', 'Chain'],
                        ['element', 'Element'],
                        ['bfactor', 'B-Factor'],
                        ['hydrophobicity', 'Hydrophob.'],
                      ] as Array<[ColorScheme, string]>
                    ).map(([scheme, label]) => (
                      <button
                        key={scheme}
                        type="button"
                        onClick={() => onUpdateRep({ colorScheme: scheme })}
                        className={`px-2 py-1.5 text-[11px] rounded border transition-colors ${
                          activeModel.representation.colorScheme === scheme
                            ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-200'
                            : 'bg-[#0B0F19] border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Select a model from the hierarchy above.</p>
            )}
          </div>

          <div className="border-t border-slate-800 pt-3 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-200">
              Viewport & Publication Shading
            </h3>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['obsidian', 'Obsidian'],
                  ['clinical', 'Clinical'],
                  ['publication', 'Pure White'],
                ] as Array<[ViewportTheme, string]>
              ).map(([th, label]) => (
                <button
                  key={th}
                  type="button"
                  onClick={() => onUpdateRenderOptions({ theme: th })}
                  className={`px-2 py-1.5 text-[11px] rounded border transition-colors ${
                    renderOptions.theme === th
                      ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-200'
                      : 'bg-[#0B0F19] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5 pt-1">
              {(
                [
                  ['silhouette', 'ChimeraX Silhouette Rim'],
                  ['depthCueing', 'Exponential Depth Cueing'],
                  ['ambientOcclusion', 'Deep Cleft Contrast'],
                  ['showHbonds', 'Hydrogen Bond Pseudobonds'],
                  ['showClashes', 'Steric Clash Markers'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center justify-between text-xs text-slate-300 cursor-pointer py-0.5"
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={renderOptions[key]}
                    onChange={(e) =>
                      onUpdateRenderOptions({ [key]: e.target.checked })
                    }
                    className="accent-cyan-500 rounded"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: LIGAND & LITERATURE-GROUNDED PREDICTION ==================== */}
      {activeTab === 'ligand' && (
        <div className="space-y-4">
          {/* Primary User Feature: Name -> 3D Render + Online Literature Pocket & Conformational Change Prediction */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-100">
                Small Molecule Binding & Conformational Predictor
              </h3>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Enter any drug or small molecule name to resolve its 3D conformer via PubChem,
              search structural biology literature for predicted binding pockets, and animate
              the induced-fit protein conformational shift.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (molQuery.trim()) onResolveAndPredict(molQuery.trim());
              }}
              className="flex gap-1.5"
            >
              <input
                type="text"
                value={molQuery}
                onChange={(e) => setMolQuery(e.target.value)}
                placeholder="e.g. Ibuprofen, Aspirin, Imatinib, Caffeine"
                className="flex-1 bg-[#0A0D14] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500 min-w-0"
              />
              <button
                type="submit"
                disabled={isBusy || !molQuery.trim()}
                className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Predict
              </button>
            </form>

            {predictionError && (
              <div className="p-2 rounded border border-rose-500/40 bg-rose-500/10 text-[11px] text-rose-300">
                {predictionError}
              </div>
            )}

            {/* Literature & Conformational Prediction Output */}
            {prediction && (
              <div className="p-3 rounded border border-slate-700/80 bg-[#0B0F19] space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-cyan-300">
                      {prediction.pocketName}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {prediction.bindingMechanism} · {prediction.evidenceLevel || 'Literature-grounded'}
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px] shrink-0">
                    <div className="text-amber-400 font-semibold">
                      {prediction.estimatedAffinityKcal.toFixed(1)} kcal/mol
                    </div>
                    <div className="text-slate-400">
                      pKd {prediction.estimatedPKd.toFixed(1)} · lDDT {prediction.confidenceLddt.toFixed(2)}
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-800 pt-2 space-y-1">
                  <div className="text-[11px] font-medium text-slate-200">
                    Predicted Conformational Transition ({prediction.conformationalChange.type},{' '}
                    <span className="font-mono text-cyan-300">
                      ~{prediction.conformationalChange.magnitudeAngstroms.toFixed(1)} Å
                    </span>
                    )
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    {prediction.conformationalChange.summary}
                  </p>
                </div>

                {prediction.predictedPocketResidues?.length > 0 && (
                  <div className="border-t border-slate-800 pt-2">
                    <div className="text-[11px] font-medium text-slate-300 mb-1">
                      Mapped Pocket Residues
                    </div>
                    <div className="space-y-1 font-mono text-[11px]">
                      {prediction.predictedPocketResidues.map((r, i) => (
                        <div key={i} className="flex items-center justify-between gap-2 text-slate-300">
                          <span className="text-cyan-300 shrink-0">
                            /{r.chain}:{r.resName} {r.resSeq}
                          </span>
                          <span className="text-slate-500 truncate text-right font-sans">
                            {r.role}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="border-t border-slate-800 pt-2">
                  <div className="text-[11px] font-medium text-slate-300 mb-1">
                    Literature Synthesis
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    {prediction.literatureSummary}
                  </p>
                </div>

                {prediction.similarCompounds && prediction.similarCompounds.length > 0 && (
                  <div className="border-t border-slate-800 pt-2 space-y-1">
                    <div className="text-[11px] font-medium text-slate-300">
                      Related Research & Analogs
                    </div>
                    {prediction.similarCompounds.map((sc, i) => (
                      <div key={i} className="text-[11px] text-slate-400">
                        <span className="text-slate-200 font-medium">{sc.name}</span>
                        {sc.pdbId ? (
                          <span className="font-mono text-cyan-400 ml-1">({sc.pdbId})</span>
                        ) : null}
                        <span> — {sc.note}</span>
                      </div>
                    ))}
                  </div>
                )}

                {prediction.sources && prediction.sources.length > 0 && (
                  <div className="border-t border-slate-800 pt-2 space-y-1">
                    <div className="text-[11px] font-medium text-slate-300">
                      Grounded Sources
                    </div>
                    {prediction.sources.map((src, i) => (
                      <a
                        key={i}
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 truncate"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{src.title}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Direct SMILES Input + Presets */}
          <div className="border-t border-slate-800 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-200">
                SMILES Conformer Builder
              </h3>
              <button
                type="button"
                onClick={() => setShowSketcher((v) => !v)}
                className="text-[11px] text-cyan-400 hover:text-cyan-300 transition-colors"
              >
                {showSketcher ? 'Hide 2D Sketcher' : 'Open 2D Sketcher'}
              </button>
            </div>

            {showSketcher ? (
              <ChemicalSketcher
                onEmitSmiles={(sm, nm) => {
                  setSmilesInput(sm);
                  setSmilesName(nm);
                  onPrepareSmiles(sm, nm);
                }}
              />
            ) : (
              <>
                <input
                  type="text"
                  value={smilesName}
                  onChange={(e) => setSmilesName(e.target.value)}
                  placeholder="Ligand name"
                  className="w-full bg-[#0A0D14] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
                />
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={smilesInput}
                    onChange={(e) => setSmilesInput(e.target.value)}
                    placeholder="OpenSMILES string..."
                    className="flex-1 bg-[#0A0D14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500 min-w-0"
                  />
                  <button
                    type="button"
                    onClick={() => onPrepareSmiles(smilesInput, smilesName || 'Ligand')}
                    className="px-2.5 py-1.5 rounded bg-slate-700 hover:bg-slate-600 text-xs text-white font-medium whitespace-nowrap shrink-0 transition-colors"
                  >
                    Build 3D
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1 pt-1">
                  {LIGAND_PRESETS.slice(0, 6).map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => {
                        setSmilesInput(p.smiles);
                        setSmilesName(p.name);
                        onPrepareSmiles(p.smiles, p.name);
                      }}
                      className="px-2 py-1 text-left text-[11px] rounded border border-slate-800 hover:border-slate-600 bg-[#0B0F19] text-slate-300 truncate transition-colors"
                      title={p.notes}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 4: HYBRID MOLECULAR DOCKING ==================== */}
      {activeTab === 'docking' && (
        <div className="space-y-4">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-200">
              Docking Engine Tier
            </h3>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setDockTier('webina')}
                className={`p-2 rounded border text-left transition-colors ${
                  dockTier === 'webina'
                    ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-100'
                    : 'bg-[#0B0F19] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="text-xs font-semibold">Tier 1: Webina</div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  In-browser Vina ILS
                </div>
              </button>
              <button
                type="button"
                onClick={() => setDockTier('dynamicbind')}
                className={`p-2 rounded border text-left transition-colors ${
                  dockTier === 'dynamicbind'
                    ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-100'
                    : 'bg-[#0B0F19] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="text-xs font-semibold">Tier 2: DynamicBind</div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Induced-fit Apo→Holo
                </div>
              </button>
            </div>
          </div>

          {/* 3D Search Box Gizmo */}
          <div className="border-t border-slate-800 pt-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Box className="w-3.5 h-3.5 text-cyan-400" />
                3D Search Volume (Å)
              </h3>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={dockingBox.visible}
                  onChange={(e) => onUpdateDockingBox({ visible: e.target.checked })}
                  className="accent-cyan-500"
                />
                Show Box
              </label>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={onCenterBoxOnLigand}
                className="px-2 py-1.5 text-[11px] rounded border border-slate-700 hover:border-slate-500 bg-[#0B0F19] text-slate-200 transition-colors"
              >
                Center on Ligand
              </button>
              <button
                type="button"
                onClick={onCenterBoxOnSelection}
                className="px-2 py-1.5 text-[11px] rounded border border-slate-700 hover:border-slate-500 bg-[#0B0F19] text-slate-200 transition-colors"
              >
                Center on Selection
              </button>
            </div>

            <div className="space-y-1.5 text-[11px] font-mono">
              {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                <div key={axis} className="grid grid-cols-[18px_1fr_44px] items-center gap-2">
                  <span className="text-slate-400">{axis}</span>
                  <input
                    type="range"
                    min={-25}
                    max={25}
                    step={0.5}
                    value={dockingBox.center[idx]}
                    onChange={(e) => {
                      const next: [number, number, number] = [...dockingBox.center];
                      next[idx] = Number(e.target.value);
                      onUpdateDockingBox({ center: next, visible: true });
                    }}
                    className="lab-slider"
                  />
                  <span className="text-right text-slate-300">
                    {dockingBox.center[idx].toFixed(1)}
                  </span>
                </div>
              ))}
              <div className="grid grid-cols-[44px_1fr_44px] items-center gap-2 pt-1">
                <span className="text-slate-400">Size</span>
                <input
                  type="range"
                  min={8}
                  max={30}
                  step={1}
                  value={dockingBox.size[0]}
                  onChange={(e) => {
                    const s = Number(e.target.value);
                    onUpdateDockingBox({ size: [s, s, s], visible: true });
                  }}
                  className="lab-slider"
                />
                <span className="text-right text-slate-300">
                  {dockingBox.size[0]} Å
                </span>
              </div>
            </div>
          </div>

          {dockTier === 'webina' && (
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <label className="space-y-1">
                <span className="text-slate-400 block">Exhaustiveness</span>
                <select
                  value={exhaustiveness}
                  onChange={(e) => setExhaustiveness(Number(e.target.value))}
                  className="w-full bg-[#0A0D14] border border-slate-700 rounded px-2 py-1 font-mono text-slate-200"
                >
                  <option value={4}>4 (Fast)</option>
                  <option value={8}>8 (Standard)</option>
                  <option value={14}>14 (Thorough)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-400 block">Binding Modes</span>
                <select
                  value={numModes}
                  onChange={(e) => setNumModes(Number(e.target.value))}
                  className="w-full bg-[#0A0D14] border border-slate-700 rounded px-2 py-1 font-mono text-slate-200"
                >
                  <option value={3}>3 poses</option>
                  <option value={5}>5 poses</option>
                  <option value={8}>8 poses</option>
                </select>
              </label>
            </div>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onRunDocking(dockTier, exhaustiveness, numModes)}
            className="w-full py-2 px-4 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            {dockTier === 'webina'
              ? 'Run Webina Docking'
              : 'Run DynamicBind Induced-Fit Morph'}
          </button>

          {/* Ranked Docking Poses Table */}
          {poses.length > 0 && (
            <div className="border-t border-slate-800 pt-3">
              <h3 className="text-xs font-semibold text-slate-200 mb-2">
                Ranked Binding Poses
              </h3>
              <div className="border border-slate-800 rounded overflow-hidden">
                <table className="w-full text-[11px] font-mono">
                  <thead className="bg-[#0B0F19] text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-1.5 px-2 text-left font-medium">Pose</th>
                      <th className="py-1.5 px-2 text-right font-medium">ΔG</th>
                      <th className="py-1.5 px-2 text-right font-medium">pKd</th>
                      <th className="py-1.5 px-2 text-right font-medium">RMSD</th>
                      <th className="py-1.5 px-2 text-right font-medium">HB</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {poses.map((pose) => (
                      <tr
                        key={pose.id}
                        onClick={() => onSelectPose(pose.id)}
                        className={`cursor-pointer transition-colors ${
                          pose.visible
                            ? 'bg-cyan-500/15 text-slate-100'
                            : 'hover:bg-slate-800/50 text-slate-400'
                        }`}
                      >
                        <td className="py-1.5 px-2 text-cyan-400">{pose.id}</td>
                        <td className="py-1.5 px-2 text-right text-amber-400">
                          {pose.metrics?.vinaAffinity.toFixed(1)}
                        </td>
                        <td className="py-1.5 px-2 text-right">
                          {pose.metrics?.pKd?.toFixed(1)}
                        </td>
                        <td className="py-1.5 px-2 text-right">
                          {pose.metrics?.rmsd.toFixed(1)} Å
                        </td>
                        <td className="py-1.5 px-2 text-right">
                          {pose.metrics?.hBondCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 5: INTERACTIONS & VALIDATION ==================== */}
      {activeTab === 'analyze' && (
        <div className="space-y-4">
          {/* Quantitative Biophysics Summary Grid */}
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded border border-slate-800 bg-[#0B0F19]">
              <div className="text-[11px] text-slate-400">H-Bonds / Salt</div>
              <div className="text-lg font-mono font-semibold text-cyan-300 mt-0.5">
                {interactions.hbonds.length}
              </div>
            </div>
            <div className="p-2.5 rounded border border-slate-800 bg-[#0B0F19]">
              <div className="text-[11px] text-slate-400">Steric Clashes</div>
              <div
                className={`text-lg font-mono font-semibold mt-0.5 ${
                  interactions.clashes.length > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {interactions.clashes.length}
              </div>
            </div>
            <div className="p-2.5 rounded border border-slate-800 bg-[#0B0F19]">
              <div className="text-[11px] text-slate-400">Buried SASA</div>
              <div className="text-lg font-mono font-semibold text-slate-100 mt-0.5">
                {interactions.buriedSasa}
                <span className="text-[11px] text-slate-400 ml-1">Å²</span>
              </div>
            </div>
            <div className="p-2.5 rounded border border-slate-800 bg-[#0B0F19]">
              <div className="text-[11px] text-slate-400">Hydrophobic</div>
              <div className="text-lg font-mono font-semibold text-amber-300 mt-0.5">
                {interactions.hydrophobicContacts}
              </div>
            </div>
          </div>

          {/* Quick Selection Algebra Actions */}
          <div className="border-t border-slate-800 pt-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">Active Selection</span>
              <span className="font-mono text-[11px] text-cyan-400">
                {selectedResidueCount} res · {selectedAtomCount} atoms
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onRunQuickCommand('select protein & ligand :< 5.5')}
                className="px-2 py-1.5 text-[11px] rounded border border-slate-700 hover:border-cyan-500/50 bg-[#0B0F19] text-slate-200 flex items-center justify-center gap-1 transition-colors"
              >
                <Search className="w-3 h-3 text-cyan-400" />
                Pocket &lt; 5.5 Å
              </button>
              <button
                type="button"
                onClick={() => onRunQuickCommand('label selected')}
                className="px-2 py-1.5 text-[11px] rounded border border-slate-700 hover:border-cyan-500/50 bg-[#0B0F19] text-slate-200 flex items-center justify-center gap-1 transition-colors"
              >
                <Tag className="w-3 h-3 text-amber-400" />
                Label Selected
              </button>
              <button
                type="button"
                onClick={() => onRunQuickCommand('~label')}
                className="px-2 py-1.5 text-[11px] rounded border border-slate-800 hover:border-slate-600 bg-[#0B0F19] text-slate-400 hover:text-slate-200 transition-colors"
              >
                Clear Labels
              </button>
              <button
                type="button"
                onClick={() => onRunQuickCommand('~select')}
                className="px-2 py-1.5 text-[11px] rounded border border-slate-800 hover:border-slate-600 bg-[#0B0F19] text-slate-400 hover:text-slate-200 transition-colors"
              >
                Clear Selection
              </button>
            </div>
          </div>

          {/* Hydrogen Bond List */}
          <div className="border-t border-slate-800 pt-3">
            <h3 className="text-xs font-semibold text-slate-200 mb-2">
              Hydrogen Bonds & Salt Bridges
            </h3>
            {interactions.hbonds.length === 0 ? (
              <p className="text-xs text-slate-500">
                No polar contacts within 3.55 Å. Run docking or adjust ligand position.
              </p>
            ) : (
              <div className="space-y-1">
                {interactions.hbonds.map((hb) => (
                  <button
                    key={hb.id}
                    type="button"
                    onClick={() =>
                      onFocusInteraction(
                        hb.atomA.x,
                        hb.atomA.y,
                        hb.atomA.z,
                        hb.atomB.x,
                        hb.atomB.y,
                        hb.atomB.z
                      )
                    }
                    className="w-full px-2.5 py-1.5 rounded border border-slate-800 hover:border-cyan-500/40 bg-[#0B0F19] flex items-center justify-between text-[11px] font-mono transition-colors"
                  >
                    <span className="text-slate-200 truncate">
                      {hb.atomA.chain}:{hb.atomA.resName} {hb.atomA.resSeq}@{hb.atomA.name}
                      <span className="text-slate-500 mx-1">↔</span>
                      {hb.atomB.name}
                    </span>
                    <span
                      className={
                        hb.type === 'salt-bridge'
                          ? 'text-amber-400 shrink-0 ml-2'
                          : 'text-cyan-400 shrink-0 ml-2'
                      }
                    >
                      {hb.distance.toFixed(2)} Å
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Steric Clash List */}
          {interactions.clashes.length > 0 && (
            <div className="border-t border-slate-800 pt-3">
              <h3 className="text-xs font-semibold text-rose-400 mb-2">
                Steric Overlaps (&gt; 0.6 Å)
              </h3>
              <div className="space-y-1">
                {interactions.clashes.slice(0, 8).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() =>
                      onFocusInteraction(
                        c.atomA.x,
                        c.atomA.y,
                        c.atomA.z,
                        c.atomB.x,
                        c.atomB.y,
                        c.atomB.z
                      )
                    }
                    className="w-full px-2.5 py-1.5 rounded border border-rose-500/25 bg-rose-500/5 flex items-center justify-between text-[11px] font-mono text-rose-200"
                  >
                    <span className="truncate">
                      {c.atomA.resName} {c.atomA.resSeq}@{c.atomA.name} × {c.atomB.name}
                    </span>
                    <span className="text-rose-400 shrink-0 ml-2">
                      +{c.overlap.toFixed(2)} Å
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
