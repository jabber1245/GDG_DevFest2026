import React from 'react';
import {
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { MorphTrajectory } from '../types/molecular';

interface TrajectoryBarProps {
  trajectory: MorphTrajectory;
  frameIndex: number;
  isPlaying: boolean;
  loop: boolean;
  speed: number;
  hBondCount: number;
  clashCount: number;
  onTogglePlay: () => void;
  onSeek: (idx: number) => void;
  onToggleLoop: () => void;
  onChangeSpeed: (speed: number) => void;
  onClose: () => void;
}

export const TrajectoryBar: React.FC<TrajectoryBarProps> = ({
  trajectory,
  frameIndex,
  isPlaying,
  loop,
  speed,
  hBondCount,
  clashCount,
  onTogglePlay,
  onSeek,
  onToggleLoop,
  onChangeSpeed,
  onClose,
}) => {
  const maxIdx = Math.max(0, trajectory.frames.length - 1);
  const frame = trajectory.frames[Math.min(frameIndex, maxIdx)];

  return (
    <div className="absolute bottom-10 left-1/2 -translate-x-1/2 z-20 w-[min(680px,92%)] bg-[#0E131F]/95 border border-slate-700/80 rounded px-3.5 py-2.5 shadow-xl select-none">
      <div className="flex items-center justify-between gap-3 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-slate-100 truncate">
            {trajectory.name}
          </span>
          <span className="text-[11px] font-mono text-cyan-400 whitespace-nowrap shrink-0">
            {frame?.label}
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400 shrink-0">
          <span>RMSD {frame?.pocketRmsd.toFixed(2)} Å</span>
          <span aria-hidden="true">·</span>
          <span>ΔG {frame?.affinityEstimate.toFixed(1)} kcal/mol</span>
          <span aria-hidden="true">·</span>
          <span>lDDT {frame?.lddt.toFixed(2)}</span>
          <span aria-hidden="true">·</span>
          <span className="text-cyan-300">{hBondCount} H-bonds</span>
          {clashCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-rose-400">{clashCount} clashes</span>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 text-slate-500 hover:text-slate-200 transition-colors"
            title="Exit trajectory playback"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => onSeek(0)}
          className="p-1 text-slate-400 hover:text-white transition-colors"
          title="Jump to Apo state"
        >
          <SkipBack className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onTogglePlay}
          className="px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-medium flex items-center gap-1 transition-colors shrink-0"
        >
          {isPlaying ? (
            <>
              <Pause className="w-3.5 h-3.5" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5" />
              <span>Play</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => onSeek(maxIdx)}
          className="p-1 text-slate-400 hover:text-white transition-colors"
          title="Jump to Holo state"
        >
          <SkipForward className="w-3.5 h-3.5" />
        </button>

        <input
          type="range"
          min={0}
          max={maxIdx}
          step={1}
          value={frameIndex}
          onChange={(e) => onSeek(Number(e.target.value))}
          className="lab-slider flex-1"
          aria-label="Conformational trajectory frame"
        />

        <span className="text-[11px] font-mono text-slate-400 w-12 text-right shrink-0">
          {frameIndex}/{maxIdx}
        </span>

        <button
          type="button"
          onClick={onToggleLoop}
          className={`p-1 rounded transition-colors ${
            loop
              ? 'text-cyan-400 bg-cyan-500/15'
              : 'text-slate-500 hover:text-slate-200'
          }`}
          title="Loop trajectory"
        >
          <Repeat className="w-3.5 h-3.5" />
        </button>

        <select
          value={speed}
          onChange={(e) => onChangeSpeed(Number(e.target.value))}
          className="bg-[#0A0D14] border border-slate-700 rounded px-1.5 py-0.5 text-[11px] font-mono text-slate-300 focus:outline-none focus:border-cyan-500"
          aria-label="Playback speed"
        >
          <option value={0.5}>0.5x</option>
          <option value={1}>1.0x</option>
          <option value={2}>2.0x</option>
        </select>
      </div>
    </div>
  );
};
