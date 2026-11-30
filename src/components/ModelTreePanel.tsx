import React from 'react';
import {
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Trash2,
} from 'lucide-react';
import { MolecularModel } from '../types/molecular';

interface ModelTreePanelProps {
  models: MolecularModel[];
  activeModelId: string;
  onSelectModel: (id: string) => void;
  onToggleVisibility: (id: string) => void;
  onFocusModel: (id: string) => void;
  onExportModel: (id: string, asPdbqt: boolean) => void;
  onDeleteModel: (id: string) => void;
}

export const ModelTreePanel: React.FC<ModelTreePanelProps> = ({
  models,
  activeModelId,
  onSelectModel,
  onToggleVisibility,
  onFocusModel,
  onExportModel,
  onDeleteModel,
}) => {
  return (
    <section className="border-b border-slate-800 flex flex-col max-h-[34%] min-h-[140px]">
      <div className="px-3.5 py-2 border-b border-slate-800/80 flex items-center justify-between">
        <h2 className="text-xs font-semibold text-slate-200 tracking-wide">
          Model Hierarchy
        </h2>
        <span className="text-[11px] font-mono text-slate-500">
          {models.length} {models.length === 1 ? 'model' : 'models'}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {models.length === 0 ? (
          <div className="p-4 text-xs text-slate-500">
            No structures loaded. Open a PDB entry or benchmark complex.
          </div>
        ) : (
          models.map((m) => {
            const isSub = Boolean(m.parentId);
            const isActive = m.id === activeModelId;
            const activeReps = [
              m.representation.cartoon && 'Ribbon',
              m.representation.sticks && 'Sticks',
              m.representation.spheres && 'VDW',
              m.representation.surface && 'Surface',
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <div
                key={m.id}
                onClick={() => onSelectModel(m.id)}
                className={`group px-3 py-2 flex items-center gap-2 cursor-pointer transition-colors ${
                  isSub ? 'pl-6' : ''
                } ${
                  isActive
                    ? 'bg-cyan-500/10 text-slate-100'
                    : 'hover:bg-slate-800/40 text-slate-300'
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleVisibility(m.id);
                  }}
                  className={`p-0.5 rounded transition-colors ${
                    m.visible
                      ? 'text-cyan-400 hover:text-cyan-300'
                      : 'text-slate-600 hover:text-slate-400'
                  }`}
                  title={m.visible ? 'Hide model' : 'Show model'}
                >
                  {m.visible ? (
                    <Eye className="w-3.5 h-3.5" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5" />
                  )}
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-mono font-semibold text-cyan-400 shrink-0">
                      {m.id}
                    </span>
                    <span className="text-xs font-medium truncate">{m.name}</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 flex items-center gap-1.5 truncate">
                    <span>{m.atoms.length} atoms</span>
                    {m.metrics ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-400">
                          {m.metrics.vinaAffinity.toFixed(1)} kcal/mol
                        </span>
                      </>
                    ) : activeReps ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{activeReps}</span>
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onFocusModel(m.id);
                    }}
                    className="p-1 text-slate-400 hover:text-cyan-300"
                    title="Center camera on model"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onExportModel(m.id, m.kind !== 'receptor');
                    }}
                    className="p-1 text-slate-400 hover:text-slate-100"
                    title={m.kind === 'receptor' ? 'Export PDB' : 'Export PDBQT'}
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteModel(m.id);
                    }}
                    className="p-1 text-slate-400 hover:text-rose-400"
                    title="Remove model"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};
