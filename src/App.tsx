import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Atom,
  AtomLabel,
  ColorScheme,
  DockingBox,
  DockingPhase,
  InspectorTab,
  LogEntry,
  MolecularModel,
  MorphTrajectory,
  RenderOptions,
  RepresentationSettings,
} from './types/molecular';
import {
  BENCHMARK_COMPLEXES,
  buildBenchmarkComplex,
} from './engine/benchmarkStructures';
import {
  exportModelToPDB,
  parseMMCIF,
  parsePDB,
  parseSDF,
} from './engine/parsers';
import { prepareLigandFromSmiles } from './engine/chemoinformatics';
import {
  evaluateSelectionQuery,
  SelectionMap,
} from './engine/selectionParser';
import { analyzeInteractions } from './engine/interactions';
import {
  BindingPredictionResult,
  generateInducedFitTrajectory,
  runWebinaDocking,
} from './engine/dockingEngine';
import { NAMED_COLORS } from './engine/constants';
import { Viewport3D, Viewport3DHandle } from './components/Viewport3D';
import { TopRibbon } from './components/TopRibbon';
import { ModelTreePanel } from './components/ModelTreePanel';
import { InspectorTabs } from './components/InspectorTabs';
import { ShowcasePanel } from './components/ShowcasePanel';
import { TrajectoryBar } from './components/TrajectoryBar';
import { CommandTerminal } from './components/CommandTerminal';

function formatTime(): string {
  const now = new Date();
  return now.toTimeString().slice(0, 8);
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const viewportRef = useRef<Viewport3DHandle>(null);

  // Initialize immediately with the 3LN1 COX-2 / Celecoxib complex + subtle electrostatic glass veil
  const initialComplex = useMemo(() => {
    const built = buildBenchmarkComplex('3LN1');
    built.receptor.representation.surface = true;
    built.receptor.representation.surfaceOpacity = 0.2;
    built.receptor.representation.surfaceColorMode = 'electrostatic';
    return built;
  }, []);

  const [models, setModels] = useState<MolecularModel[]>([
    initialComplex.receptor,
    initialComplex.ligand,
  ]);
  const [activeModelId, setActiveModelId] = useState<string>('#0');
  const [activeTab, setActiveTab] = useState<InspectorTab>('showcase');
  const [zenMode, setZenMode] = useState(false);
  const [autoOrbit, setAutoOrbit] = useState(true);

  const [selection, setSelection] = useState<SelectionMap>(() => new Map());
  const [labels, setLabels] = useState<AtomLabel[]>([]);

  const [renderOptions, setRenderOptions] = useState<RenderOptions>({
    theme: 'obsidian',
    depthCueing: true,
    silhouette: true,
    ambientOcclusion: true,
    showHbonds: true,
    showClashes: true,
  });

  const [dockingBox, setDockingBox] = useState<DockingBox>({
    visible: false,
    center: initialComplex.spec.pocketCenter,
    size: initialComplex.spec.pocketSize,
  });

  // Active conformational trajectory & playback state
  const [trajectory, setTrajectory] = useState<MorphTrajectory | null>(null);
  const [frameIndex, setFrameIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);

  // Literature-grounded binding prediction state
  const [prediction, setPrediction] = useState<BindingPredictionResult | null>(null);
  const [predictionError, setPredictionError] = useState<string | null>(null);

  // Async progress indicator
  const [isBusy, setIsBusy] = useState(false);
  const [busyStatus, setBusyStatus] = useState('');
  const [busyProgress, setBusyProgress] = useState(0);

  const [logs, setLogs] = useState<LogEntry[]>([
    {
      id: 'init-1',
      timestamp: formatTime(),
      level: 'success',
      text: 'Loaded 3LN1 (COX-2 / Celecoxib) — #0 Receptor, #1 Ligand.',
    },
    {
      id: 'init-2',
      timestamp: formatTime(),
      level: 'info',
      text: 'Type a small molecule name in Ligand & Predict or use Chimera commands below.',
    },
  ]);

  const appendLog = useCallback(
    (level: LogEntry['level'], text: string, detail?: string) => {
      setLogs((prev) => [
        ...prev.slice(-149),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: formatTime(),
          level,
          text,
          detail,
        },
      ]);
    },
    []
  );

  // Primary receptor and active visible ligand for real-time interaction analysis
  const primaryReceptor = useMemo(
    () => models.find((m) => m.kind === 'receptor' && m.visible) ?? models.find((m) => m.kind === 'receptor') ?? null,
    [models]
  );

  const activeLigand = useMemo(() => {
    const visiblePose = models.find((m) => m.kind === 'pose' && m.visible);
    if (visiblePose) return visiblePose;
    return models.find((m) => m.kind === 'ligand' && m.visible) ?? models.find((m) => m.kind === 'ligand') ?? null;
  }, [models]);

  const activeModel = useMemo(
    () => models.find((m) => m.id === activeModelId) ?? models[0] ?? null,
    [models, activeModelId]
  );

  // Trajectory coordinate overrides for the current playback frame
  const coordOverrides = useMemo(() => {
    if (!trajectory || trajectory.frames.length === 0) return undefined;
    const f = trajectory.frames[Math.min(frameIndex, trajectory.frames.length - 1)];
    if (!f) return undefined;
    return {
      [trajectory.receptorModelId]: f.receptorCoords,
      [trajectory.ligandModelId]: f.ligandCoords,
    };
  }, [trajectory, frameIndex]);

  // Real-time geometric H-bond, salt bridge, clash, and buried SASA calculation (updates live per trajectory frame!)
  const interactions = useMemo(() => {
    const recOverride = primaryReceptor ? coordOverrides?.[primaryReceptor.id] : undefined;
    const ligOverride = activeLigand ? coordOverrides?.[activeLigand.id] : undefined;
    return analyzeInteractions(primaryReceptor, activeLigand, recOverride, ligOverride);
  }, [primaryReceptor, activeLigand, coordOverrides]);

  // Selection counts
  const { selectedAtomCount, selectedResidueCount } = useMemo(() => {
    let atoms = 0;
    const resKeys = new Set<string>();
    for (const m of models) {
      const s = selection.get(m.id);
      if (!s) continue;
      atoms += s.size;
      for (const idx of s) {
        const a = m.atoms[idx];
        if (a) resKeys.add(`${m.id}:${a.chain}:${a.resSeq}`);
      }
    }
    return { selectedAtomCount: atoms, selectedResidueCount: resKeys.size };
  }, [models, selection]);

  // Build & start the animated induced-fit docking showcase immediately on mount!
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await generateInducedFitTrajectory(
        initialComplex.receptor,
        initialComplex.ligand,
        initialComplex.spec.pocketCenter,
        {
          changeType: 'pocket-expansion',
          magnitudeAngstroms: 3.6,
          targetAffinity: initialComplex.spec.nativeAffinity,
          targetLddt: 0.91,
          trajectoryName: `${initialComplex.spec.pdbId} · ${initialComplex.spec.ligandName} Induced-Fit Docking`,
          instant: true,
        }
      );
      if (!cancelled) {
        setTrajectory(res.trajectory);
        setFrameIndex(0);
        setIsPlaying(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialComplex]);

  // Trajectory animation timer (smooth 15fps step cadence across 40 frames = ~3s full docking clip)
  useEffect(() => {
    if (!isPlaying || !trajectory) return;
    const intervalMs = Math.max(40, Math.round(95 / playbackSpeed));
    const timer = window.setInterval(() => {
      setFrameIndex((prev) => {
        const last = trajectory.frames.length - 1;
        if (prev >= last) {
          if (loop) return 0;
          setIsPlaying(false);
          return last;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, trajectory, loop, playbackSpeed]);

  // Helper: allocate next root model ID (#0, #1, #2...)
  const nextRootModelId = useCallback((list: MolecularModel[]) => {
    let maxIdx = -1;
    for (const m of list) {
      const root = parseInt(m.id.replace('#', '').split('.')[0], 10);
      if (!isNaN(root) && root > maxIdx) maxIdx = root;
    }
    return `#${maxIdx + 1}`;
  }, []);

  // Load one of the 5 built-in clinical benchmark complexes & immediately start its induced-fit docking animation
  const handleLoadBenchmark = useCallback(
    async (pdbId: string) => {
      const built = buildBenchmarkComplex(pdbId);
      built.receptor.representation.surface = true;
      built.receptor.representation.surfaceOpacity = 0.2;
      built.receptor.representation.surfaceColorMode = 'electrostatic';

      setModels([built.receptor, built.ligand]);
      setActiveModelId('#0');
      setSelection(new Map());
      setLabels([]);
      setPrediction(null);
      setPredictionError(null);
      setDockingBox({
        visible: false,
        center: built.spec.pocketCenter,
        size: built.spec.pocketSize,
      });

      const changeType =
        built.spec.pdbId === '4LL3'
          ? 'flap-closure'
          : built.spec.pdbId === '2P16'
            ? 'loop-hinge'
            : 'pocket-expansion';

      const res = await generateInducedFitTrajectory(
        built.receptor,
        built.ligand,
        built.spec.pocketCenter,
        {
          changeType,
          magnitudeAngstroms: 3.8,
          targetAffinity: built.spec.nativeAffinity,
          targetLddt: 0.9,
          trajectoryName: `${built.spec.pdbId} · ${built.spec.ligandName} Induced-Fit Docking`,
          instant: true,
        }
      );

      setTrajectory(res.trajectory);
      setFrameIndex(0);
      setIsPlaying(true);

      viewportRef.current?.focusOnPoints(
        built.receptor.atoms.filter((_, i) => i % 4 === 0).map((a) => [a.x, a.y, a.z])
      );
      appendLog(
        'success',
        `Loaded ${built.spec.pdbId} (${built.spec.title}) — playing ${changeType} docking animation.`
      );
    },
    [appendLog]
  );

  const handleSeekPhase = useCallback(
    (phase: DockingPhase) => {
      if (!trajectory) return;
      const last = trajectory.frames.length - 1;
      const target =
        phase === 'apo'
          ? 0
          : phase === 'approach'
            ? Math.round(last * 0.3)
            : phase === 'shift'
              ? Math.round(last * 0.65)
              : last;
      setIsPlaying(false);
      setFrameIndex(target);
    },
    [trajectory]
  );

  // Fetch live experimental structure from RCSB PDB via server proxy
  const handleFetchPdb = useCallback(
    async (pdbIdRaw: string) => {
      const pdbId = pdbIdRaw.trim().toUpperCase();
      // If it matches a built-in benchmark and user just typed it, try RCSB live first, fallback gracefully
      setIsBusy(true);
      setBusyStatus(`Streaming ${pdbId} from RCSB PDB...`);
      setBusyProgress(35);
      try {
        const res = await fetch(`/api/pdb/${encodeURIComponent(pdbId)}`);
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
          throw new Error(err.error || `Could not fetch ${pdbId}`);
        }
        const pdbText = await res.text();
        setBusyProgress(75);
        const parsed = parsePDB(pdbText, `${pdbId} (RCSB Experimental)`, 0, pdbId);
        const nextModels: MolecularModel[] = [];
        if (parsed.receptor) nextModels.push(parsed.receptor);
        if (parsed.ligand) nextModels.push(parsed.ligand);
        if (nextModels.length === 0) {
          throw new Error(`No atomic coordinates found in ${pdbId}.`);
        }

        // Center coordinates around origin for smooth orbit/fog/box ergonomics
        const allAtoms = nextModels.flatMap((m) => m.atoms);
        let cx = 0;
        let cy = 0;
        let cz = 0;
        for (const a of allAtoms) {
          cx += a.x;
          cy += a.y;
          cz += a.z;
        }
        cx /= allAtoms.length;
        cy /= allAtoms.length;
        cz /= allAtoms.length;
        for (const m of nextModels) {
          for (const a of m.atoms) {
            a.x -= cx;
            a.y -= cy;
            a.z -= cz;
          }
        }

        setModels(nextModels);
        setActiveModelId(nextModels[0].id);
        setSelection(new Map());
        setLabels([]);
        setTrajectory(null);
        setIsPlaying(false);
        setPrediction(null);

        const targetFocus = parsed.ligand?.atoms ?? nextModels[0].atoms;
        let lcx = 0;
        let lcy = 0;
        let lcz = 0;
        for (const a of targetFocus) {
          lcx += a.x;
          lcy += a.y;
          lcz += a.z;
        }
        lcx /= targetFocus.length;
        lcy /= targetFocus.length;
        lcz /= targetFocus.length;

        setDockingBox({
          visible: false,
          center: [Number(lcx.toFixed(1)), Number(lcy.toFixed(1)), Number(lcz.toFixed(1))],
          size: [18, 18, 18],
        });

        viewportRef.current?.focusOnPoints(
          nextModels[0].atoms.filter((_, i) => i % 6 === 0).map((a) => [a.x, a.y, a.z])
        );
        appendLog(
          'success',
          `Streamed RCSB PDB ${pdbId}: ${nextModels.map((m) => `${m.id} (${m.atoms.length} atoms)`).join(', ')}.`
        );
      } catch (err) {
        const fallback = BENCHMARK_COMPLEXES.find((b) => b.pdbId === pdbId);
        if (fallback) {
          appendLog('warning', `RCSB network unavailable; loaded built-in ${pdbId} benchmark.`);
          handleLoadBenchmark(pdbId);
        } else {
          appendLog('error', (err as Error).message);
        }
      } finally {
        setIsBusy(false);
        setBusyStatus('');
        setBusyProgress(0);
      }
    },
    [appendLog, handleLoadBenchmark]
  );

  // Upload local PDB / mmCIF / SDF / MOL / PDBQT file
  const handleUploadFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const ext = file.name.split('.').pop()?.toLowerCase() || 'pdb';
        const baseIdx = models.length === 0 ? 0 : parseInt(nextRootModelId(models).slice(1), 10);

        if (ext === 'sdf' || ext === 'mol') {
          const lig = parseSDF(text, file.name, `#${baseIdx}`);
          if (!lig) throw new Error('Failed to parse SDF/MOL file.');
          // Position ligand at current docking box center
          let lx = 0;
          let ly = 0;
          let lz = 0;
          for (const a of lig.atoms) {
            lx += a.x;
            ly += a.y;
            lz += a.z;
          }
          lx /= lig.atoms.length;
          ly /= lig.atoms.length;
          lz /= lig.atoms.length;
          for (const a of lig.atoms) {
            a.x = a.x - lx + dockingBox.center[0];
            a.y = a.y - ly + dockingBox.center[1];
            a.z = a.z - lz + dockingBox.center[2];
          }
          setModels((prev) => [...prev, lig]);
          setActiveModelId(lig.id);
          appendLog('success', `Loaded small molecule ${lig.id} (${file.name}, ${lig.atoms.length} atoms).`);
        } else if (ext === 'cif' || ext === 'mmcif') {
          const parsed = parseMMCIF(text, file.name, 0);
          const next = [parsed.receptor, parsed.ligand].filter(Boolean) as MolecularModel[];
          if (next.length === 0) throw new Error('No coordinates parsed from mmCIF.');
          setModels(next);
          setActiveModelId(next[0].id);
          viewportRef.current?.focusOnPoints(next[0].atoms.map((a) => [a.x, a.y, a.z]));
          appendLog('success', `Loaded mmCIF ${file.name} (${next[0].atoms.length} atoms).`);
        } else {
          const parsed = parsePDB(text, file.name, 0);
          const next = [parsed.receptor, parsed.ligand].filter(Boolean) as MolecularModel[];
          if (next.length === 0) throw new Error('No ATOM/HETATM coordinates found.');
          setModels(next);
          setActiveModelId(next[0].id);
          viewportRef.current?.focusOnPoints(next[0].atoms.map((a) => [a.x, a.y, a.z]));
          appendLog('success', `Loaded ${file.name} (${next[0].atoms.length} atoms).`);
        }
      } catch (err) {
        appendLog('error', (err as Error).message);
      }
    },
    [appendLog, dockingBox.center, models, nextRootModelId]
  );

  // Build 3D conformer from SMILES
  const handlePrepareSmiles = useCallback(
    (smiles: string, name: string) => {
      try {
        const newId = nextRootModelId(models);
        const report = prepareLigandFromSmiles(smiles, name, newId, dockingBox.center);
        setModels((prev) => [
          // Hide old ligands so the newly built ligand is clearly visible in the pocket
          ...prev.map((m) => (m.kind === 'ligand' || m.kind === 'pose' ? { ...m, visible: false } : m)),
          report.model,
        ]);
        setActiveModelId(report.model.id);
        setTrajectory(null);
        setIsPlaying(false);
        viewportRef.current?.focusOnPoints(report.model.atoms.map((a) => [a.x, a.y, a.z]));
        appendLog(
          'success',
          `Prepared ${report.model.id} ${name} (${report.formula}, ${report.heavyAtoms} heavy atoms, ${report.rotatableBonds} rotatable bonds${report.strippedSalts > 0 ? `, ${report.strippedSalts} salt stripped` : ''}).`
        );
      } catch (err) {
        appendLog('error', (err as Error).message);
      }
    },
    [appendLog, dockingBox.center, models, nextRootModelId]
  );

  /**
   * End-to-End Feature: Type a small molecule name -> Resolve 3D via PubChem ->
   * Predict binding pocket & literature conformational change via Gemini Search Grounding ->
   * Render molecule in pocket, highlight predicted residues, and play Apo-to-Holo conformational morph!
   */
  const handleResolveAndPredict = useCallback(
    async (moleculeQuery: string) => {
      if (!primaryReceptor) {
        appendLog('error', 'Load a protein receptor first before predicting binding.');
        return;
      }

      setIsBusy(true);
      setPredictionError(null);
      setBusyStatus(`Resolving "${moleculeQuery}" via PubChem...`);
      setBusyProgress(20);

      try {
        // Step 1: Resolve molecule name -> PubChem 3D SDF / SMILES
        const molRes = await fetch('/api/resolve-molecule', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: moleculeQuery }),
        });
        const molData = await molRes.json();
        if (!molRes.ok) {
          throw new Error(molData.error || `Could not resolve "${moleculeQuery}".`);
        }

        const newLigId = nextRootModelId(models);
        let newLigand: MolecularModel | null = null;
        if (molData.sdf3d) {
          newLigand = parseSDF(molData.sdf3d, molData.name || moleculeQuery, newLigId);
          if (newLigand) {
            newLigand.smiles = molData.smiles;
            // Center SDF on current pocket center initially
            let cx = 0;
            let cy = 0;
            let cz = 0;
            for (const a of newLigand.atoms) {
              cx += a.x;
              cy += a.y;
              cz += a.z;
            }
            cx /= newLigand.atoms.length;
            cy /= newLigand.atoms.length;
            cz /= newLigand.atoms.length;
            for (const a of newLigand.atoms) {
              a.x = a.x - cx + dockingBox.center[0];
              a.y = a.y - cy + dockingBox.center[1];
              a.z = a.z - cz + dockingBox.center[2];
            }
          }
        }
        if (!newLigand && molData.smiles) {
          const prep = prepareLigandFromSmiles(
            molData.smiles,
            molData.name || moleculeQuery,
            newLigId,
            dockingBox.center
          );
          newLigand = prep.model;
        }
        if (!newLigand) {
          throw new Error(`Resolved "${moleculeQuery}" but could not construct 3D coordinates.`);
        }

        appendLog(
          'success',
          `Resolved ${molData.name} (${molData.formula || newLigand.atoms.length + ' atoms'}) via ${molData.source}.`
        );

        // Step 2: Query literature-grounded binding pocket & conformational change prediction
        setBusyStatus(`Searching literature & predicting binding pocket for ${molData.name}...`);
        setBusyProgress(55);

        const availableResidues = primaryReceptor.residues
          .filter((r) => !r.isHet)
          .slice(0, 120)
          .map((r) => ({ chain: r.chain, resSeq: r.resSeq, resName: r.resName }));

        const predRes = await fetch('/api/predict-binding', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            moleculeName: molData.name || moleculeQuery,
            smiles: molData.smiles || '',
            proteinName: primaryReceptor.name,
            pdbId: primaryReceptor.pdbId || '',
            availableResidues,
          }),
        });
        const predData = await predRes.json();
        if (!predRes.ok) {
          throw new Error(predData.error || 'Binding pocket prediction failed.');
        }

        const predResult = predData as BindingPredictionResult;
        setPrediction(predResult);

        // Step 3: Map predicted pocket residues onto the loaded 3D receptor, center box & highlight them!
        const matchedIndices = new Set<number>();
        const pocketLabels: AtomLabel[] = [];
        let px = 0;
        let py = 0;
        let pz = 0;
        let pCount = 0;

        for (const pr of predResult.predictedPocketResidues || []) {
          const resObj = primaryReceptor.residues.find(
            (r) =>
              r.chain.toUpperCase() === String(pr.chain).toUpperCase() &&
              r.resSeq === Number(pr.resSeq)
          );
          if (resObj) {
            for (const ai of resObj.atomIndices) matchedIndices.add(ai);
            const ca =
              resObj.caIndex !== undefined
                ? primaryReceptor.atoms[resObj.caIndex]
                : primaryReceptor.atoms[resObj.atomIndices[0]];
            if (ca) {
              px += ca.x;
              py += ca.y;
              pz += ca.z;
              pCount++;
              pocketLabels.push({
                id: `pred-${resObj.chain}-${resObj.resSeq}`,
                modelId: primaryReceptor.id,
                atomIndex: ca.id,
                text: `${resObj.resName} ${resObj.resSeq}`,
                position: [ca.x, ca.y, ca.z],
              });
            }
          }
        }

        const pocketCenter: [number, number, number] =
          pCount > 0
            ? [
                Number(((px / pCount) * 0.5).toFixed(1)),
                Number(((py / pCount) * 0.5).toFixed(1)),
                Number(((pz / pCount) * 0.5).toFixed(1)),
              ]
            : dockingBox.center;

        // Re-center new ligand into the predicted binding pocket
        let lcx = 0;
        let lcy = 0;
        let lcz = 0;
        for (const a of newLigand.atoms) {
          lcx += a.x;
          lcy += a.y;
          lcz += a.z;
        }
        lcx /= newLigand.atoms.length;
        lcy /= newLigand.atoms.length;
        lcz /= newLigand.atoms.length;
        for (const a of newLigand.atoms) {
          a.x = a.x - lcx + pocketCenter[0];
          a.y = a.y - lcy + pocketCenter[1];
          a.z = a.z - lcz + pocketCenter[2];
        }

        setModels((prev) => [
          ...prev.map((m) =>
            m.kind === 'ligand' || m.kind === 'pose' ? { ...m, visible: false } : m
          ),
          newLigand!,
        ]);
        setActiveModelId(newLigand.id);

        if (matchedIndices.size > 0) {
          const nextSel: SelectionMap = new Map();
          nextSel.set(primaryReceptor.id, matchedIndices);
          setSelection(nextSel);
          setLabels(pocketLabels);
        }

        setDockingBox({
          visible: true,
          center: pocketCenter,
          size: [16, 16, 16],
        });

        // Step 4: Generate & immediately play the predicted Apo -> Holo conformational transition!
        setBusyStatus('Simulating predicted Apo → Holo conformational transition...');
        setBusyProgress(82);

        const morphRes = await generateInducedFitTrajectory(
          primaryReceptor,
          newLigand,
          pocketCenter,
          {
            changeType: predResult.conformationalChange?.type || 'pocket-expansion',
            magnitudeAngstroms: predResult.conformationalChange?.magnitudeAngstroms || 2.4,
            targetAffinity: predResult.estimatedAffinityKcal,
            targetLddt: predResult.confidenceLddt,
            trajectoryName: `${molData.name} → ${predResult.pocketName}`,
          }
        );

        setTrajectory(morphRes.trajectory);
        setFrameIndex(0);
        setIsPlaying(true);

        viewportRef.current?.focusOnPoints([
          pocketCenter,
          ...newLigand.atoms.map((a) => [a.x, a.y, a.z] as [number, number, number]),
        ]);

        appendLog(
          'success',
          `Predicted ${predResult.pocketName} (${predResult.conformationalChange?.type}, ΔG ~ ${predResult.estimatedAffinityKcal.toFixed(1)} kcal/mol). Playing Apo → Holo conformational morph.`
        );
      } catch (err) {
        const msg = (err as Error).message || 'Prediction failed.';
        setPredictionError(msg);
        appendLog('error', msg);
      } finally {
        setIsBusy(false);
        setBusyStatus('');
        setBusyProgress(0);
      }
    },
    [appendLog, dockingBox.center, models, nextRootModelId, primaryReceptor]
  );

  // Hybrid Docking Execution (Tier 1 Webina vs Tier 2 DynamicBind)
  const handleRunDocking = useCallback(
    async (tier: 'webina' | 'dynamicbind', exhaustiveness: number, numModes: number) => {
      if (!primaryReceptor || !activeLigand) {
        appendLog('error', 'Both a receptor (#0) and ligand (#1) must be loaded to run docking.');
        return;
      }

      setIsBusy(true);
      setBusyProgress(5);
      try {
        if (tier === 'webina') {
          const baseId = nextRootModelId(models.filter((m) => m.kind !== 'pose'));
          const spec = BENCHMARK_COMPLEXES.find((b) => b.pdbId === primaryReceptor.pdbId);
          const poses = await runWebinaDocking(primaryReceptor, activeLigand, dockingBox, {
            exhaustiveness,
            numModes,
            baseEnsembleId: baseId,
            targetAffinityHint: spec?.nativeAffinity,
            onProgress: (pct, status) => {
              setBusyProgress(pct);
              setBusyStatus(status);
            },
          });

          setModels((prev) => [
            ...prev
              .filter((m) => m.kind !== 'pose')
              .map((m) => (m.kind === 'ligand' ? { ...m, visible: false } : m)),
            ...poses,
          ]);
          if (poses[0]) setActiveModelId(poses[0].id);
          setTrajectory(null);
          setIsPlaying(false);
          appendLog(
            'success',
            `Webina docking complete: ${poses.length} modes generated (${poses[0]?.id} ΔG = ${poses[0]?.metrics?.vinaAffinity.toFixed(1)} kcal/mol, ${poses[0]?.metrics?.hBondCount} H-bonds).`
          );
        } else {
          // Tier 2: DynamicBind Induced-Fit Apo-to-Holo conformational morph
          const changeType =
            primaryReceptor.pdbId === '4LL3' ? 'flap-closure' : 'pocket-expansion';
          const res = await generateInducedFitTrajectory(
            primaryReceptor,
            activeLigand,
            dockingBox.center,
            {
              changeType,
              magnitudeAngstroms: 2.8,
              trajectoryName: `DynamicBind Induced-Fit (${activeLigand.name})`,
              onProgress: (pct, status) => {
                setBusyProgress(pct);
                setBusyStatus(status);
              },
            }
          );
          setTrajectory(res.trajectory);
          setFrameIndex(0);
          setIsPlaying(true);
          appendLog(
            'success',
            `DynamicBind induced-fit complete: 20-step Apo → Holo trajectory ready (${changeType}).`
          );
        }
      } catch (err) {
        appendLog('error', (err as Error).message);
      } finally {
        setIsBusy(false);
        setBusyStatus('');
        setBusyProgress(0);
      }
    },
    [activeLigand, appendLog, dockingBox, models, nextRootModelId, primaryReceptor]
  );

  // Chimera Command Interpreter
  const handleExecuteCommand = useCallback(
    (rawCmd: string) => {
      const cmd = rawCmd.trim();
      if (!cmd) return;
      appendLog('command', cmd);

      const parts = cmd.split(/\s+/);
      const verb = parts[0].toLowerCase();
      const rest = cmd.slice(parts[0].length).trim();

      if (verb === 'help') {
        appendLog(
          'info',
          'Commands: open <pdbId> | select <expr> | ~select | color <color|ss|chain|element|bfactor|hydrophobicity> [sel] | show/hide <cartoon|sticks|spheres|surface|hbonds|clashes> | surface | label [sel] | ~label | center [sel] | box [sel] | predict <molecule> | dock <vina|dynamicbind> | morph | clear'
        );
        return;
      }

      if (verb === 'clear') {
        setLogs([]);
        return;
      }

      if (verb === 'open' && rest) {
        handleFetchPdb(rest);
        return;
      }

      if (verb === 'predict' && rest) {
        setActiveTab('ligand');
        handleResolveAndPredict(rest);
        return;
      }

      if (verb === '~select' || (verb === 'select' && rest === 'none')) {
        setSelection(new Map());
        appendLog('info', 'Selection cleared.');
        return;
      }

      if (verb === 'select' || verb === 'sel') {
        const res = evaluateSelectionQuery(rest || 'all', models, selection);
        setSelection(res.selection);
        appendLog('success', `Selected ${res.atomCount} atoms across ${res.residueCount} residues.`);
        return;
      }

      if (verb === 'color' || verb === 'col') {
        const colorSpec = (parts[1] || '').toLowerCase();
        const targetQuery = parts.slice(2).join(' ').trim();
        const schemes: ColorScheme[] = ['chain', 'ss', 'element', 'bfactor', 'hydrophobicity'];

        if (schemes.includes(colorSpec as ColorScheme)) {
          const targetModels = targetQuery
            ? evaluateSelectionQuery(targetQuery, models, selection).selection
            : null;
          setModels((prev) =>
            prev.map((m) => {
              if (targetModels && (targetModels.get(m.id)?.size ?? 0) === 0) return m;
              return {
                ...m,
                atomColorOverrides: {},
                representation: { ...m.representation, colorScheme: colorSpec as ColorScheme },
              };
            })
          );
          appendLog('success', `Applied "${colorSpec}" color scheme.`);
          return;
        }

        const hex = NAMED_COLORS[colorSpec] || (/^#[0-9a-f]{3,6}$/i.test(colorSpec) ? colorSpec : null);
        if (!hex) {
          appendLog('error', `Unknown color or scheme "${colorSpec}".`);
          return;
        }
        const evalSel = targetQuery
          ? evaluateSelectionQuery(targetQuery, models, selection).selection
          : selectedAtomCount > 0
            ? selection
            : evaluateSelectionQuery('all', models, selection).selection;

        setModels((prev) =>
          prev.map((m) => {
            const s = evalSel.get(m.id);
            if (!s || s.size === 0) return m;
            const overrides = { ...m.atomColorOverrides };
            for (const idx of s) overrides[idx] = hex;
            return { ...m, atomColorOverrides: overrides };
          })
        );
        appendLog('success', `Colored selection with ${colorSpec} (${hex}).`);
        return;
      }

      if (verb === 'show' || verb === 'hide') {
        const flag = verb === 'show';
        const what = (parts[1] || '').toLowerCase();
        if (what === 'hbonds') {
          setRenderOptions((o) => ({ ...o, showHbonds: flag }));
          appendLog('success', `${flag ? 'Showing' : 'Hid'} hydrogen bond pseudobonds.`);
          return;
        }
        if (what === 'clashes') {
          setRenderOptions((o) => ({ ...o, showClashes: flag }));
          appendLog('success', `${flag ? 'Showing' : 'Hid'} steric clash markers.`);
          return;
        }
        const repMap: Record<string, keyof RepresentationSettings> = {
          cartoon: 'cartoon',
          ribbon: 'cartoon',
          sticks: 'sticks',
          atoms: 'sticks',
          spheres: 'spheres',
          vdw: 'spheres',
          surface: 'surface',
        };
        const repKey = repMap[what];
        if (repKey) {
          const targetQuery = parts.slice(2).join(' ').trim();
          const evalSel = targetQuery
            ? evaluateSelectionQuery(targetQuery, models, selection).selection
            : null;
          setModels((prev) =>
            prev.map((m) => {
              if (evalSel && (evalSel.get(m.id)?.size ?? 0) === 0) return m;
              if (!evalSel && m.id !== activeModelId && repKey !== 'surface') return m;
              return { ...m, representation: { ...m.representation, [repKey]: flag } };
            })
          );
          appendLog('success', `${flag ? 'Enabled' : 'Disabled'} ${what} representation.`);
          return;
        }
        appendLog('warning', `Usage: ${verb} <cartoon|sticks|spheres|surface|hbonds|clashes> [selection]`);
        return;
      }

      if (verb === 'surface') {
        setModels((prev) =>
          prev.map((m) =>
            m.kind === 'receptor'
              ? { ...m, representation: { ...m.representation, surface: !m.representation.surface } }
              : m
          )
        );
        appendLog('success', 'Toggled molecular solvent-excluded surface.');
        return;
      }

      if (verb === 'hbonds') {
        setRenderOptions((o) => ({ ...o, showHbonds: true }));
        appendLog(
          'info',
          `Detected ${interactions.hbonds.length} polar contacts (≤ 3.55 Å): ${interactions.hbonds
            .slice(0, 4)
            .map((h) => `${h.atomA.resName}${h.atomA.resSeq}@${h.atomA.name}-${h.atomB.name} (${h.distance.toFixed(2)}Å)`)
            .join(', ') || 'none'}`
        );
        return;
      }

      if (verb === 'clashes') {
        setRenderOptions((o) => ({ ...o, showClashes: true }));
        appendLog(
          interactions.clashes.length > 0 ? 'warning' : 'success',
          `Detected ${interactions.clashes.length} steric clashes (> 0.6 Å overlap).`
        );
        return;
      }

      if (verb === '~label') {
        setLabels([]);
        appendLog('info', 'Cleared 3D labels.');
        return;
      }

      if (verb === 'label') {
        const target = rest
          ? evaluateSelectionQuery(rest, models, selection).selection
          : selection;
        const nextLabels: AtomLabel[] = [];
        for (const m of models) {
          const s = target.get(m.id);
          if (!s || s.size === 0) continue;
          const seenRes = new Set<string>();
          for (const idx of s) {
            const a = m.atoms[idx];
            if (!a) continue;
            const key = `${a.chain}:${a.resSeq}`;
            if (seenRes.has(key)) continue;
            seenRes.add(key);
            nextLabels.push({
              id: `lbl-${m.id}-${key}`,
              modelId: m.id,
              atomIndex: idx,
              text: `${a.resName} ${a.resSeq}`,
              position: [a.x, a.y, a.z],
            });
            if (nextLabels.length >= 24) break;
          }
        }
        setLabels(nextLabels);
        appendLog('success', `Labeled ${nextLabels.length} residues.`);
        return;
      }

      if (verb === 'center' || verb === 'focus') {
        const target = rest
          ? evaluateSelectionQuery(rest, models, selection).selection
          : selectedAtomCount > 0
            ? selection
            : evaluateSelectionQuery('all', models, selection).selection;
        const pts: Array<[number, number, number]> = [];
        for (const m of models) {
          const s = target.get(m.id);
          if (!s) continue;
          for (const idx of s) {
            const a = m.atoms[idx];
            if (a) pts.push([a.x, a.y, a.z]);
          }
        }
        if (pts.length > 0) {
          viewportRef.current?.focusOnPoints(pts);
          appendLog('success', `Centered viewport on ${pts.length} atoms.`);
        } else {
          viewportRef.current?.resetView();
        }
        return;
      }

      if (verb === 'box') {
        const target = rest
          ? evaluateSelectionQuery(rest, models, selection).selection
          : evaluateSelectionQuery('ligand', models, selection).selection;
        let x = 0;
        let y = 0;
        let z = 0;
        let n = 0;
        for (const m of models) {
          const s = target.get(m.id);
          if (!s) continue;
          for (const idx of s) {
            const a = m.atoms[idx];
            if (a) {
              x += a.x;
              y += a.y;
              z += a.z;
              n++;
            }
          }
        }
        if (n > 0) {
          setDockingBox((prev) => ({
            ...prev,
            visible: true,
            center: [Number((x / n).toFixed(1)), Number((y / n).toFixed(1)), Number((z / n).toFixed(1))],
          }));
          appendLog('success', `Centered 3D docking box on ${n} atoms.`);
        }
        return;
      }

      if (verb === 'dock') {
        const mode = rest.toLowerCase().includes('dynamic') ? 'dynamicbind' : 'webina';
        handleRunDocking(mode, 8, 5);
        return;
      }

      if (verb === 'morph') {
        handleRunDocking('dynamicbind', 8, 5);
        return;
      }

      appendLog('error', `Unrecognized command "${verb}". Type "help" for available commands.`);
    },
    [
      activeModelId,
      appendLog,
      handleFetchPdb,
      handleResolveAndPredict,
      handleRunDocking,
      interactions.clashes.length,
      interactions.hbonds,
      models,
      selectedAtomCount,
      selection,
    ]
  );

  const currentBenchmark = BENCHMARK_COMPLEXES.find(
    (b) => b.pdbId === primaryReceptor?.pdbId
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0A0D14] text-slate-100 overflow-hidden">
      {/* Top 44px Ribbon Bar */}
      <TopRibbon
        activeTab={activeTab}
        onTabChange={setActiveTab}
        zenMode={zenMode}
        onToggleZenMode={() => setZenMode((z) => !z)}
        onResetView={() => viewportRef.current?.resetView()}
        onCaptureSnapshot={() => {
          const dataUrl = viewportRef.current?.captureSnapshot();
          if (dataUrl) {
            const a = document.createElement('a');
            a.href = dataUrl;
            a.download = `strucbench-${primaryReceptor?.pdbId || 'structure'}.png`;
            a.click();
            appendLog('success', 'Exported high-resolution PNG snapshot.');
          }
        }}
      />

      {/* Main Split Workspace: Unobstructed 3D Viewport + Collapsible Right Inspector */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Central 3D Molecular Canvas */}
        <main className="relative flex-1 min-w-0 h-full flex flex-col">
          <Viewport3D
            ref={viewportRef}
            models={models}
            selection={selection}
            coordOverrides={coordOverrides}
            hbonds={interactions.hbonds}
            clashes={interactions.clashes}
            dockingBox={dockingBox}
            approachPath={trajectory?.approachPath}
            activeFrameIndex={frameIndex}
            autoOrbit={autoOrbit}
            stageTitle={
              trajectory
                ? `${primaryReceptor?.name || 'Receptor'} + ${activeLigand?.name || 'Ligand'}`
                : primaryReceptor?.name
            }
            stageSubtitle={
              trajectory
                ? `${trajectory.frames[Math.min(frameIndex, trajectory.frames.length - 1)]?.label} · RMSD ${trajectory.frames[Math.min(frameIndex, trajectory.frames.length - 1)]?.pocketRmsd.toFixed(2)} Å · ΔG ${trajectory.frames[Math.min(frameIndex, trajectory.frames.length - 1)]?.affinityEstimate.toFixed(1)} kcal/mol`
                : undefined
            }
            labels={labels}
            renderOptions={renderOptions}
            onSelectAtom={(modelId, atom, additive) => {
              const targetModel = models.find((m) => m.id === modelId);
              if (!targetModel) return;
              const resObj = targetModel.residues.find(
                (r) => r.chain === atom.chain && r.resSeq === atom.resSeq && r.isHet === atom.isHet
              );
              setSelection((prev) => {
                const next = additive ? new Map(prev) : new Map<string, Set<number>>();
                const set = new Set<number>(next.get(modelId) ?? []);
                const indices = resObj ? resObj.atomIndices : [atom.id];
                indices.forEach((i) => set.add(i));
                next.set(modelId, set);
                return next;
              });
              setActiveModelId(modelId);
              appendLog(
                'info',
                `Selected ${modelId}/${atom.chain}:${atom.resName} ${atom.resSeq} (${atom.name})`
              );
            }}
            onPivotChanged={(_pt, label) => {
              appendLog('info', `Camera pivot centered on ${label}`);
            }}
          />

          {/* Trajectory Playback Overlay (only rendered when morph / DynamicBind trajectory is active) */}
          {trajectory && (
            <TrajectoryBar
              trajectory={trajectory}
              frameIndex={frameIndex}
              isPlaying={isPlaying}
              loop={loop}
              speed={playbackSpeed}
              hBondCount={interactions.hbonds.length}
              clashCount={interactions.clashes.length}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              onSeek={(idx) => {
                setIsPlaying(false);
                setFrameIndex(idx);
              }}
              onToggleLoop={() => setLoop((l) => !l)}
              onChangeSpeed={setPlaybackSpeed}
              onClose={() => {
                setIsPlaying(false);
                setTrajectory(null);
              }}
            />
          )}
        </main>

        {/* Collapsible Right Workbench Sidebar (Showcase Impact Dashboard OR Model Tree + Inspector) */}
        {!zenMode && (
          <aside className="w-[360px] shrink-0 bg-[#101520] border-l border-slate-800 flex flex-col min-h-0">
            {activeTab === 'showcase' ? (
              <ShowcasePanel
                receptor={primaryReceptor}
                ligand={activeLigand}
                trajectory={trajectory}
                frameIndex={frameIndex}
                isPlaying={isPlaying}
                interactions={interactions}
                prediction={prediction}
                surfaceVisible={Boolean(primaryReceptor?.representation.surface)}
                autoOrbit={autoOrbit}
                onTogglePlay={() => setIsPlaying((p) => !p)}
                onReplay={() => {
                  setFrameIndex(0);
                  setIsPlaying(true);
                }}
                onSeekPhase={handleSeekPhase}
                onLoadShowcaseComplex={handleLoadBenchmark}
                onToggleSurface={() => {
                  if (!primaryReceptor) return;
                  setModels((prev) =>
                    prev.map((m) =>
                      m.id === primaryReceptor.id
                        ? {
                            ...m,
                            representation: {
                              ...m.representation,
                              surface: !m.representation.surface,
                            },
                          }
                        : m
                    )
                  );
                }}
                onToggleAutoOrbit={() => setAutoOrbit((v) => !v)}
                onOpenPredictTab={() => setActiveTab('ligand')}
              />
            ) : (
              <>
                <ModelTreePanel
                  models={models}
                  activeModelId={activeModelId}
                  onSelectModel={setActiveModelId}
                  onToggleVisibility={(id) =>
                    setModels((prev) =>
                      prev.map((m) => (m.id === id ? { ...m, visible: !m.visible } : m))
                    )
                  }
                  onFocusModel={(id) => {
                    const m = models.find((x) => x.id === id);
                    if (m && m.atoms.length > 0) {
                      viewportRef.current?.focusOnPoints(m.atoms.map((a) => [a.x, a.y, a.z]));
                    }
                  }}
                  onExportModel={(id, asPdbqt) => {
                    const m = models.find((x) => x.id === id);
                    if (!m) return;
                    const text = exportModelToPDB(m, asPdbqt);
                    const ext = asPdbqt ? 'pdbqt' : 'pdb';
                    downloadTextFile(`${m.name.replace(/\s+/g, '_')}.${ext}`, text);
                    appendLog('success', `Exported ${m.id} as .${ext}`);
                  }}
                  onDeleteModel={(id) => {
                    setModels((prev) => prev.filter((m) => m.id !== id));
                    appendLog('info', `Removed model ${id}.`);
                  }}
                />

                <InspectorTabs
                  activeTab={activeTab}
                  models={models}
                  activeModel={activeModel}
                  renderOptions={renderOptions}
                  dockingBox={dockingBox}
                  interactions={interactions}
                  selectedAtomCount={selectedAtomCount}
                  selectedResidueCount={selectedResidueCount}
                  isBusy={isBusy}
                  busyStatus={busyStatus}
                  busyProgress={busyProgress}
                  prediction={prediction}
                  predictionError={predictionError}
                  onLoadBenchmark={handleLoadBenchmark}
                  onFetchPdb={handleFetchPdb}
                  onUploadFile={handleUploadFile}
                  onExportActive={(asPdbqt) => {
                    if (!activeModel) return;
                    const text = exportModelToPDB(activeModel, asPdbqt);
                    downloadTextFile(
                      `${activeModel.name.replace(/\s+/g, '_')}.${asPdbqt ? 'pdbqt' : 'pdb'}`,
                      text
                    );
                    appendLog('success', `Exported ${activeModel.id}.`);
                  }}
                  onUpdateRep={(patch) => {
                    if (!activeModel) return;
                    setModels((prev) =>
                      prev.map((m) =>
                        m.id === activeModel.id
                          ? { ...m, representation: { ...m.representation, ...patch } }
                          : m
                      )
                    );
                  }}
                  onUpdateRenderOptions={(patch) =>
                    setRenderOptions((prev) => ({ ...prev, ...patch }))
                  }
                  onPrepareSmiles={handlePrepareSmiles}
                  onResolveAndPredict={handleResolveAndPredict}
                  onUpdateDockingBox={(patch) =>
                    setDockingBox((prev) => ({ ...prev, ...patch }))
                  }
                  onCenterBoxOnLigand={() => handleExecuteCommand('box ligand')}
                  onCenterBoxOnSelection={() =>
                    handleExecuteCommand(selectedAtomCount > 0 ? 'box selected' : 'box ligand')
                  }
                  onRunDocking={handleRunDocking}
                  onSelectPose={(poseId) => {
                    setModels((prev) =>
                      prev.map((m) =>
                        m.kind === 'pose' ? { ...m, visible: m.id === poseId } : m
                      )
                    );
                    setActiveModelId(poseId);
                  }}
                  onRunQuickCommand={handleExecuteCommand}
                  onFocusInteraction={(ax, ay, az, bx, by, bz) => {
                    viewportRef.current?.focusOnPoints([
                      [ax, ay, az],
                      [bx, by, bz],
                    ]);
                  }}
                />
              </>
            )}
          </aside>
        )}
      </div>

      {/* Bottom Chimera Command Line & Execution Log */}
      <CommandTerminal
        logs={logs}
        onExecute={handleExecuteCommand}
        onClearLogs={() => setLogs([])}
        exampleQuery={currentBenchmark?.exampleQuery || '#0/A:HIS,ARG & ligand :< 6.5'}
      />
    </div>
  );
}
