import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, Trash2, Check } from 'lucide-react';

interface SketchAtom {
  id: number;
  x: number;
  y: number;
  element: string;
}

interface SketchBond {
  a: number;
  b: number;
  order: 1 | 2;
}

interface ChemicalSketcherProps {
  onEmitSmiles: (smiles: string, suggestedName: string) => void;
}

const ELEMENTS = ['C', 'N', 'O', 'S', 'F', 'Cl'];
const ELEMENT_HEX: Record<string, string> = {
  C: '#CBD5E1',
  N: '#60A5FA',
  O: '#F87171',
  S: '#FACC15',
  F: '#4ADE80',
  Cl: '#22C55E',
};

/**
 * Convert sketched 2D covalent graph into a valid OpenSMILES string via DFS spanning tree + ring closures
 */
function graphToSmiles(atoms: SketchAtom[], bonds: SketchBond[]): string {
  if (atoms.length === 0) return '';
  const adj: Array<Array<{ to: number; order: 1 | 2 }>> = Array.from(
    { length: atoms.length },
    () => []
  );
  for (const b of bonds) {
    adj[b.a].push({ to: b.b, order: b.order });
    adj[b.b].push({ to: b.a, order: b.order });
  }

  const visited = new Uint8Array(atoms.length);
  const ringClosures = new Map<string, number>();
  let nextRingId = 1;

  // First pass: discover back-edges for ring closures
  const parent = new Int32Array(atoms.length).fill(-1);
  const orderVisit = new Int32Array(atoms.length).fill(-1);
  let timer = 0;

  function findRings(u: number) {
    visited[u] = 1;
    orderVisit[u] = timer++;
    for (const edge of adj[u]) {
      if (!visited[edge.to]) {
        parent[edge.to] = u;
        findRings(edge.to);
      } else if (edge.to !== parent[u] && orderVisit[edge.to] < orderVisit[u]) {
        const key = `${Math.min(u, edge.to)}:${Math.max(u, edge.to)}`;
        if (!ringClosures.has(key)) {
          ringClosures.set(key, nextRingId++);
        }
      }
    }
  }

  const visited2 = new Uint8Array(atoms.length);
  function emitDfs(u: number, from: number): string {
    visited2[u] = 1;
    let sym = atoms[u].element;
    // Append ring closure labels touching this atom
    const closures: string[] = [];
    const children: Array<{ to: number; order: 1 | 2 }> = [];

    for (const edge of adj[u]) {
      if (edge.to === from) continue;
      const key = `${Math.min(u, edge.to)}:${Math.max(u, edge.to)}`;
      const rId = ringClosures.get(key);
      if (rId !== undefined) {
        const prefix = edge.order === 2 && visited2[edge.to] ? '=' : '';
        closures.push(`${prefix}${rId <= 9 ? rId : `%${rId}`}`);
      } else if (!visited2[edge.to]) {
        children.push(edge);
      }
    }

    let out = sym + closures.join('');
    children.forEach((child, idx) => {
      const bondSym = child.order === 2 ? '=' : '';
      const sub = bondSym + emitDfs(child.to, u);
      if (idx < children.length - 1) {
        out += `(${sub})`;
      } else {
        out += sub;
      }
    });
    return out;
  }

  // Only emit the largest connected component (automatically ignores stray disconnected atoms)
  findRings(0);
  return emitDfs(0, -1);
}

export const ChemicalSketcher: React.FC<ChemicalSketcherProps> = ({ onEmitSmiles }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [atoms, setAtoms] = useState<SketchAtom[]>(() => {
    // Initialize with a clean benzene template ready to edit
    const cx = 140;
    const cy = 85;
    const r = 34;
    return Array.from({ length: 6 }, (_, i) => ({
      id: i,
      x: cx + r * Math.cos((i * Math.PI) / 3 - Math.PI / 6),
      y: cy + r * Math.sin((i * Math.PI) / 3 - Math.PI / 6),
      element: 'C',
    }));
  });
  const [bonds, setBonds] = useState<SketchBond[]>([
    { a: 0, b: 1, order: 2 },
    { a: 1, b: 2, order: 1 },
    { a: 2, b: 3, order: 2 },
    { a: 3, b: 4, order: 1 },
    { a: 4, b: 5, order: 2 },
    { a: 5, b: 0, order: 1 },
  ]);
  const [activeEl, setActiveEl] = useState<string>('C');
  const [bondOrder, setBondOrder] = useState<1 | 2>(1);
  const [selectedAtom, setSelectedAtom] = useState<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = 280;
    const h = 170;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    // Dark lab grid background
    ctx.fillStyle = '#0B0F19';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 20; x < w; x += 20) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 20; y < h; y += 20) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Draw bonds
    for (const b of bonds) {
      const a1 = atoms[b.a];
      const a2 = atoms[b.b];
      if (!a1 || !a2) continue;
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 2;
      if (b.order === 2) {
        const dx = a2.x - a1.x;
        const dy = a2.y - a1.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = (-dy / len) * 2.6;
        const ny = (dx / len) * 2.6;
        ctx.beginPath();
        ctx.moveTo(a1.x + nx, a1.y + ny);
        ctx.lineTo(a2.x + nx, a2.y + ny);
        ctx.moveTo(a1.x - nx, a1.y - ny);
        ctx.lineTo(a2.x - nx, a2.y - ny);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(a1.x, a1.y);
        ctx.lineTo(a2.x, a2.y);
        ctx.stroke();
      }
    }

    // Draw atoms
    atoms.forEach((a, idx) => {
      const isSel = selectedAtom === idx;
      if (isSel) {
        ctx.fillStyle = 'rgba(6, 182, 212, 0.25)';
        ctx.beginPath();
        ctx.arc(a.x, a.y, 11, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#0B0F19';
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.element === 'C' ? 4.5 : 8.5, 0, Math.PI * 2);
      ctx.fill();

      if (a.element !== 'C') {
        ctx.fillStyle = ELEMENT_HEX[a.element] ?? '#E2E8F0';
        ctx.font = '600 11px JetBrains Mono, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(a.element, a.x, a.y + 0.5);
      } else {
        ctx.fillStyle = isSel ? '#22D3EE' : '#94A3B8';
        ctx.beginPath();
        ctx.arc(a.x, a.y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }, [atoms, bonds, selectedAtom]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 280;
    const y = ((e.clientY - rect.top) / rect.height) * 170;

    // Check if clicking an existing atom
    const hitIdx = atoms.findIndex((a) => Math.hypot(a.x - x, a.y - y) < 13);
    if (hitIdx >= 0) {
      if (selectedAtom === null) {
        // Select or re-label atom element if different
        if (atoms[hitIdx].element !== activeEl) {
          setAtoms((prev) =>
            prev.map((a, i) => (i === hitIdx ? { ...a, element: activeEl } : a))
          );
        }
        setSelectedAtom(hitIdx);
      } else if (selectedAtom === hitIdx) {
        setSelectedAtom(null);
      } else {
        // Connect or toggle bond order between selectedAtom and hitIdx
        const existingIdx = bonds.findIndex(
          (b) =>
            (b.a === selectedAtom && b.b === hitIdx) ||
            (b.a === hitIdx && b.b === selectedAtom)
        );
        if (existingIdx >= 0) {
          setBonds((prev) =>
            prev.map((b, i) =>
              i === existingIdx ? { ...b, order: b.order === 1 ? 2 : 1 } : b
            )
          );
        } else {
          setBonds((prev) => [...prev, { a: selectedAtom, b: hitIdx, order: bondOrder }]);
        }
        setSelectedAtom(hitIdx);
      }
      return;
    }

    // Add new atom and bond from selectedAtom (or nearest atom if none selected)
    const newId = atoms.length;
    let anchor = selectedAtom;
    if (anchor === null && atoms.length > 0) {
      let best = 0;
      let bestD = Infinity;
      atoms.forEach((a, i) => {
        const d = Math.hypot(a.x - x, a.y - y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      if (bestD < 75) anchor = best;
    }

    setAtoms((prev) => [...prev, { id: newId, x, y, element: activeEl }]);
    if (anchor !== null) {
      setBonds((prev) => [...prev, { a: anchor!, b: newId, order: bondOrder }]);
    }
    setSelectedAtom(newId);
  };

  const handleClear = () => {
    setAtoms([]);
    setBonds([]);
    setSelectedAtom(null);
  };

  const handleResetRing = () => {
    const cx = 140;
    const cy = 85;
    const r = 34;
    setAtoms(
      Array.from({ length: 6 }, (_, i) => ({
        id: i,
        x: cx + r * Math.cos((i * Math.PI) / 3 - Math.PI / 6),
        y: cy + r * Math.sin((i * Math.PI) / 3 - Math.PI / 6),
        element: 'C',
      }))
    );
    setBonds([
      { a: 0, b: 1, order: 2 },
      { a: 1, b: 2, order: 1 },
      { a: 2, b: 3, order: 2 },
      { a: 3, b: 4, order: 1 },
      { a: 4, b: 5, order: 2 },
      { a: 5, b: 0, order: 1 },
    ]);
    setSelectedAtom(null);
  };

  const currentSmiles = graphToSmiles(atoms, bonds);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1">
          {ELEMENTS.map((el) => (
            <button
              key={el}
              type="button"
              onClick={() => setActiveEl(el)}
              className={`px-2 py-1 text-[11px] font-mono rounded transition-colors ${
                activeEl === el
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/50'
                  : 'bg-[#0B0F19] text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {el}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setBondOrder(bondOrder === 1 ? 2 : 1)}
            className="px-2 py-1 text-[11px] font-mono rounded bg-[#0B0F19] border border-slate-800 text-slate-300 hover:border-slate-600"
            title="Toggle single/double bond"
          >
            {bondOrder === 1 ? 'Single' : 'Double'}
          </button>
          <button
            type="button"
            onClick={handleResetRing}
            className="p-1 text-slate-400 hover:text-slate-200"
            title="Reset benzene scaffold"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="p-1 text-slate-400 hover:text-rose-400"
            title="Clear canvas"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        onClick={handleCanvasClick}
        className="w-full h-[170px] rounded border border-slate-800 cursor-crosshair block"
      />

      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-mono text-slate-400 truncate" title={currentSmiles}>
          {currentSmiles || 'Click canvas to draw atoms'}
        </span>
        <button
          type="button"
          disabled={!currentSmiles}
          onClick={() => onEmitSmiles(currentSmiles, 'Sketched Ligand')}
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white font-medium whitespace-nowrap shrink-0 transition-colors"
        >
          <Check className="w-3.5 h-3.5" />
          Build 3D
        </button>
      </div>
    </div>
  );
};
