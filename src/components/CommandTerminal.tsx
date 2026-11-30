import React, { useRef, useState } from 'react';
import { ChevronDown, ChevronUp, CornerDownLeft, Terminal, Trash2 } from 'lucide-react';
import { LogEntry } from '../types/molecular';

interface CommandTerminalProps {
  logs: LogEntry[];
  onExecute: (cmd: string) => void;
  onClearLogs: () => void;
  exampleQuery: string;
}

export const CommandTerminal: React.FC<CommandTerminalProps> = ({
  logs,
  onExecute,
  onClearLogs,
  exampleQuery,
}) => {
  const [input, setInput] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  const submitCommand = (raw?: string) => {
    const cmd = (raw ?? input).trim();
    if (!cmd) return;
    onExecute(cmd);
    setHistory((prev) => [cmd, ...prev.slice(0, 39)]);
    setHistIdx(-1);
    if (!raw) setInput('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitCommand();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length > 0) {
        const next = Math.min(history.length - 1, histIdx + 1);
        setHistIdx(next);
        setInput(history[next]);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx <= 0) {
        setHistIdx(-1);
        setInput('');
      } else {
        const next = histIdx - 1;
        setHistIdx(next);
        setInput(history[next]);
      }
    }
  };

  const latestLog = logs[logs.length - 1];

  return (
    <div className="shrink-0 bg-[#0E131F] border-t border-slate-800 flex flex-col z-20">
      {/* Expandable Log Drawer */}
      {expanded && (
        <div className="h-44 border-b border-slate-800 bg-[#0A0D14] flex flex-col">
          <div className="px-3 py-1.5 border-b border-slate-800/80 flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-300">Execution Log</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => submitCommand(`select ${exampleQuery}`)}
                className="text-cyan-400 hover:text-cyan-300 font-mono transition-colors"
              >
                Try: select {exampleQuery}
              </button>
              <button
                type="button"
                onClick={() => submitCommand('predict Aspirin')}
                className="text-amber-400 hover:text-amber-300 font-mono transition-colors"
              >
                Try: predict Aspirin
              </button>
              <button
                type="button"
                onClick={onClearLogs}
                className="text-slate-500 hover:text-slate-300 flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" />
                Clear
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1 font-mono text-[11px]">
            {logs.map((entry) => (
              <div key={entry.id} className="flex items-start gap-2 leading-relaxed">
                <span className="text-slate-600 shrink-0">{entry.timestamp}</span>
                <span
                  className={
                    entry.level === 'command'
                      ? 'text-cyan-300'
                      : entry.level === 'success'
                        ? 'text-emerald-400'
                        : entry.level === 'warning'
                          ? 'text-amber-400'
                          : entry.level === 'error'
                            ? 'text-rose-400'
                            : 'text-slate-300'
                  }
                >
                  {entry.level === 'command' ? `> ${entry.text}` : entry.text}
                </span>
                {entry.detail && (
                  <span className="text-slate-500 truncate">{entry.detail}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Single-Line Chimera Command Bar */}
      <div className="h-9 px-3 flex items-center gap-2.5">
        <Terminal className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
        <span className="text-xs font-mono text-slate-400 shrink-0">Command</span>
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={`select ${exampleQuery}  |  color bfactor #0  |  predict Ibuprofen  |  help`}
          className="flex-1 bg-transparent text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none min-w-0"
          aria-label="Chimera command input"
        />

        {latestLog && !expanded && (
          <span
            className={`hidden xl:inline text-[11px] font-mono truncate max-w-[340px] ${
              latestLog.level === 'error'
                ? 'text-rose-400'
                : latestLog.level === 'success'
                  ? 'text-emerald-400'
                  : 'text-slate-500'
            }`}
            title={latestLog.text}
          >
            {latestLog.text}
          </span>
        )}

        <button
          type="button"
          onClick={() => submitCommand()}
          className="px-2 py-1 text-[11px] font-mono text-slate-300 hover:text-white hover:bg-slate-800 rounded flex items-center gap-1 transition-colors shrink-0"
          title="Execute command"
        >
          <CornerDownLeft className="w-3 h-3" />
          Run
        </button>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="px-2 py-1 text-[11px] text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded flex items-center gap-1 transition-colors shrink-0"
          title={expanded ? 'Collapse log' : 'Expand log'}
        >
          <span>Log ({logs.length})</span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5" />
          )}
        </button>
      </div>
    </div>
  );
};
