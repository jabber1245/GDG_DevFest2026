import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  Atom,
  AtomLabel,
  DockingBox,
  HoverAtomInfo,
  HydrogenBond,
  MolecularModel,
  RenderOptions,
  StericClash,
} from '../types/molecular';
import {
  MolecularRenderer,
  ProjectedLabel,
} from '../engine/molecularRenderer';
import { SelectionMap } from '../engine/selectionParser';

export interface Viewport3DHandle {
  focusOnPoints: (points: Array<[number, number, number]>, instant?: boolean) => void;
  resetView: () => void;
  captureSnapshot: () => string;
}

interface Viewport3DProps {
  models: MolecularModel[];
  selection: SelectionMap;
  coordOverrides?: Record<string, Float32Array>;
  hbonds: HydrogenBond[];
  clashes: StericClash[];
  dockingBox: DockingBox;
  approachPath?: Array<[number, number, number]>;
  activeFrameIndex?: number;
  autoOrbit?: boolean;
  stageTitle?: string;
  stageSubtitle?: string;
  labels: AtomLabel[];
  renderOptions: RenderOptions;
  onSelectAtom: (modelId: string, atom: Atom, additive: boolean) => void;
  onPivotChanged: (point: [number, number, number], label: string) => void;
}

export const Viewport3D = forwardRef<Viewport3DHandle, Viewport3DProps>(
  (
    {
      models,
      selection,
      coordOverrides,
      hbonds,
      clashes,
      dockingBox,
      approachPath,
      activeFrameIndex = 0,
      autoOrbit = false,
      stageTitle,
      stageSubtitle,
      labels,
      renderOptions,
      onSelectAtom,
      onPivotChanged,
    },
    ref
  ) => {
    const mountRef = useRef<HTMLDivElement>(null);
    const rendererRef = useRef<MolecularRenderer | null>(null);
    const callbacksRef = useRef({ onSelectAtom, onPivotChanged });
    callbacksRef.current = { onSelectAtom, onPivotChanged };

    const [hoverInfo, setHoverInfo] = useState<HoverAtomInfo | null>(null);
    const [projectedLabels, setProjectedLabels] = useState<ProjectedLabel[]>([]);
    const [webglError, setWebglError] = useState<string | null>(null);

    useImperativeHandle(ref, () => ({
      focusOnPoints: (pts, instant) => rendererRef.current?.focusOnPoints(pts, instant),
      resetView: () => rendererRef.current?.resetView(),
      captureSnapshot: () => rendererRef.current?.captureSnapshot() ?? '',
    }));

    // Initialize WebGL renderer once on mount
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      try {
        const engine = new MolecularRenderer(container, {
          onHoverAtom: (info) => setHoverInfo(info),
          onSelectAtom: (modelId, atom, additive) =>
            callbacksRef.current.onSelectAtom(modelId, atom, additive),
          onPivotChanged: (pt, label) =>
            callbacksRef.current.onPivotChanged(pt, label),
          onLabelsProjected: (proj) => setProjectedLabels(proj),
        });
        rendererRef.current = engine;
        return () => {
          engine.dispose();
          rendererRef.current = null;
        };
      } catch (err) {
        setWebglError((err as Error).message || 'WebGL2 initialization failed.');
      }
    }, []);

    useEffect(() => {
      rendererRef.current?.setRenderOptions(renderOptions);
    }, [renderOptions]);

    useEffect(() => {
      rendererRef.current?.syncModels(models, selection, coordOverrides);
    }, [models, selection, coordOverrides, renderOptions.silhouette]);

    useEffect(() => {
      rendererRef.current?.syncInteractions(
        hbonds,
        clashes,
        renderOptions.showHbonds,
        renderOptions.showClashes
      );
    }, [hbonds, clashes, renderOptions.showHbonds, renderOptions.showClashes]);

    useEffect(() => {
      rendererRef.current?.syncDockingBox(dockingBox);
    }, [dockingBox]);

    useEffect(() => {
      rendererRef.current?.syncApproachPath(approachPath ?? [], activeFrameIndex);
    }, [approachPath, activeFrameIndex]);

    useEffect(() => {
      rendererRef.current?.setAutoOrbit(autoOrbit);
    }, [autoOrbit]);

    useEffect(() => {
      rendererRef.current?.setLabels(labels);
    }, [labels]);

    const isLightViewport = renderOptions.theme !== 'obsidian';

    return (
      <div className="relative flex-1 w-full h-full overflow-hidden select-none">
        {/* Isolated WebGL canvas mount — sibling DOM overlays never interfere */}
        <div ref={mountRef} className="w-full h-full" />

        {/* Clean Top-Left Stage Caption for Live Presentations */}
        {stageTitle && (
          <div
            className={`pointer-events-none absolute top-4 left-4 z-10 px-3 py-2 rounded border ${
              isLightViewport
                ? 'bg-white/90 border-slate-200 text-slate-900'
                : 'bg-[#0E131F]/88 border-slate-800 text-slate-100'
            }`}
          >
            <div className="text-xs font-semibold tracking-tight">{stageTitle}</div>
            {stageSubtitle && (
              <div
                className={`text-[11px] font-mono mt-0.5 ${
                  isLightViewport ? 'text-slate-600' : 'text-cyan-400'
                }`}
              >
                {stageSubtitle}
              </div>
            )}
          </div>
        )}

        {webglError && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0A0D14] text-slate-300 p-6">
            <div className="max-w-md border border-slate-800 bg-[#101520] p-6 rounded">
              <h2 className="text-sm font-semibold text-slate-100 mb-2">
                3D Viewport Unavailable
              </h2>
              <p className="text-xs text-slate-400 leading-relaxed">{webglError}</p>
            </div>
          </div>
        )}

        {/* 3D-Projected Residue / Atom Labels */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
          {projectedLabels.map(
            (lbl) =>
              lbl.visible && (
                <div
                  key={lbl.id}
                  style={{
                    transform: `translate(${lbl.x + 8}px, ${lbl.y - 12}px)`,
                  }}
                  className={`absolute top-0 left-0 px-1.5 py-0.5 text-[11px] font-mono leading-none rounded border whitespace-nowrap ${
                    isLightViewport
                      ? 'bg-white/95 text-slate-900 border-slate-300 shadow-sm'
                      : 'bg-[#0B0F19]/92 text-cyan-200 border-cyan-500/40'
                  }`}
                >
                  {lbl.text}
                </div>
              )
          )}
        </div>

        {/* Atom Hover HUD Tooltip (Zero backdrop-blur for software WebGL stability) */}
        {hoverInfo && (
          <div
            style={{
              transform: `translate(${Math.min(
                hoverInfo.screenX + 14,
                (mountRef.current?.clientWidth ?? 800) - 240
              )}px, ${Math.max(12, hoverInfo.screenY - 38)}px)`,
            }}
            className="pointer-events-none absolute top-0 left-0 z-20 px-2.5 py-1.5 rounded border border-slate-700 bg-[#0D1320]/95 text-xs font-mono text-slate-100 shadow-lg whitespace-nowrap"
          >
            <span className="text-cyan-400 font-semibold">{hoverInfo.modelId}</span>
            <span className="text-slate-500 mx-1">/</span>
            <span>Chain {hoverInfo.atom.chain}</span>
            <span className="text-slate-500 mx-1">/</span>
            <span className="text-amber-300">
              {hoverInfo.atom.resName} {hoverInfo.atom.resSeq}
            </span>
            <span className="text-slate-500 mx-1">/</span>
            <span className="text-slate-100">{hoverInfo.atom.name}</span>
            <span className="text-slate-400 ml-2 text-[10px]">
              ({hoverInfo.atom.element} · B {hoverInfo.atom.bFactor.toFixed(1)})
            </span>
          </div>
        )}

        {/* Discreet Bottom-Left Spatial Control Legend */}
        <div
          className={`pointer-events-none absolute bottom-3 left-3 z-10 text-[11px] font-mono flex items-center gap-3 ${
            isLightViewport ? 'text-slate-600' : 'text-slate-400'
          }`}
        >
          <span>Drag: Orbit</span>
          <span aria-hidden="true">·</span>
          <span>Right-Drag: Pan</span>
          <span aria-hidden="true">·</span>
          <span>Right-Click Atom: Set Pivot</span>
          <span aria-hidden="true">·</span>
          <span>Scroll: Zoom</span>
        </div>
      </div>
    );
  }
);

Viewport3D.displayName = 'Viewport3D';
