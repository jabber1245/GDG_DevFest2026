import React from 'react';
import {
  Camera,
  Maximize2,
  Minimize2,
  RotateCcw,
} from 'lucide-react';
import { InspectorTab } from '../types/molecular';

interface TopRibbonProps {
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  zenMode: boolean;
  onToggleZenMode: () => void;
  onResetView: () => void;
  onCaptureSnapshot: () => void;
}

const TABS: Array<{ id: InspectorTab; label: string }> = [
  { id: 'showcase', label: 'Showcase' },
  { id: 'ligand', label: 'Predict Molecule' },
  { id: 'represent', label: 'Represent' },
  { id: 'docking', label: 'Docking' },
  { id: 'analyze', label: 'Analyze' },
  { id: 'file', label: 'File' },
];

export const TopRibbon: React.FC<TopRibbonProps> = ({
  activeTab,
  onTabChange,
  zenMode,
  onToggleZenMode,
  onResetView,
  onCaptureSnapshot,
}) => {
  return (
    <header className="h-11 shrink-0 bg-[#0E131F] border-b border-slate-800 px-4 flex items-center justify-between gap-8 select-none">
      {/* Zone 1: Single-line Brand Wordmark */}
      <span className="text-[15px] font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
        StrucBench
      </span>

      {/* Zone 2: Clean Single-Line Workbench Navigation Tabs */}
      <nav className="flex items-center gap-1 overflow-x-auto">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id && !zenMode;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                if (zenMode) onToggleZenMode();
                onTabChange(tab.id);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Compact Viewport Utility Actions */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onResetView}
          className="px-2.5 py-1 text-xs text-slate-300 hover:text-white hover:bg-slate-800 rounded transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          title="Reset 3D camera"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Reset</span>
        </button>
        <button
          type="button"
          onClick={onCaptureSnapshot}
          className="px-2.5 py-1 text-xs text-slate-300 hover:text-white hover:bg-slate-800 rounded transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          title="Export publication PNG snapshot"
        >
          <Camera className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Snapshot</span>
        </button>
        <button
          type="button"
          onClick={onToggleZenMode}
          className="px-2.5 py-1 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 rounded transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          title="Toggle full-viewport Zen mode"
        >
          {zenMode ? (
            <>
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Show Panels</span>
            </>
          ) : (
            <>
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Zen</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
};
