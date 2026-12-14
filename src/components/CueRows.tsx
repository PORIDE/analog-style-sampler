import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { GripVertical, HelpCircle, Trash2 } from 'lucide-react';
import type { Cue } from '../types';

interface Props {
  cues: Cue[];
  currentIndex: number;
  onSelect: (index: number) => void;
  onRename: (id: string, label: string) => void;
  onRemove: (index: number) => void;
  onMove: (id: string, targetIndex: number) => void;
}

export function CueRows({ cues, currentIndex, onSelect, onRename, onRemove, onMove }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; pointerId: number; x: number; y: number; active: boolean; frame: number } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [insertion, setInsertion] = useState<number | null>(null);

  const insertionAt = (x: number, y: number) => {
    const container = list.current;
    if (!container) return null;
    const box = container.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
    const rotated = matchMedia('(orientation: portrait)').matches;
    const rows = Array.from(container.querySelectorAll('[data-cue-row]'));
    const index = rows.findIndex(row => {
      const rect = row.getBoundingClientRect();
      return rotated ? x > (rect.left + rect.right) / 2 : y < (rect.top + rect.bottom) / 2;
    });
    return index < 0 ? rows.length : index;
  };

  const trackDrag = () => {
    const state = drag.current;
    const container = list.current;
    if (!state?.active || !container) return;
    const box = container.getBoundingClientRect();
    const rotated = matchMedia('(orientation: portrait)').matches;
    const position = rotated ? box.right - state.x : state.y - box.top;
    const length = rotated ? box.width : box.height;
    const across = rotated ? state.y >= box.top && state.y <= box.bottom : state.x >= box.left && state.x <= box.right;
    if (across && position >= 0 && position <= length) {
      if (position < 28) container.scrollTop -= 6;
      else if (position > length - 28) container.scrollTop += 6;
    }
    setInsertion(insertionAt(state.x, state.y));
    state.frame = requestAnimationFrame(trackDrag);
  };

  const clearDrag = () => {
    if (drag.current) cancelAnimationFrame(drag.current.frame);
    drag.current = null;
    setDragging(null);
    setInsertion(null);
  };
  useEffect(() => () => { if (drag.current) cancelAnimationFrame(drag.current.frame); }, []);

  const finishDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const state = drag.current;
    if (state?.pointerId !== event.pointerId) return;
    const index = state.active ? insertionAt(event.clientX, event.clientY) : null;
    if (index !== null) {
      const from = cues.findIndex(cue => cue.id === state.id);
      if (from !== -1) onMove(state.id, index > from ? index - 1 : index);
    }
    clearDrag();
  };

  return (
    <div ref={list} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain custom-scrollbar pr-1" role="region" aria-label="キュー一覧">
      {cues.length === 0 ? (
        <div className="flex min-h-16 h-full flex-col items-center justify-center rounded-xl border border-dashed border-[#3f3f46]/50 bg-[#0a0a0c] p-2 text-center">
          <HelpCircle size={18} aria-hidden="true" className="mb-1 text-[#718096]" />
          <p className="text-[11px] text-[#a1a1aa]">パッドを右クリックまたは長押しして追加</p>
        </div>
      ) : cues.map((cue, index) => {
        const active = index === currentIndex;
        return (
          <div key={cue.id} data-cue-row={cue.id}
            onClick={event => { if (event.target === event.currentTarget) onSelect(index); }}
            className={`relative flex items-center gap-1 rounded-xl border p-1.5 ${active ? 'border-[#f59e8b] bg-[#f59e8b]/10' : 'border-[#3f3f46]/40 bg-[#0a0a0c]'} ${dragging === cue.id ? 'opacity-50' : ''}`}>
            {insertion === index && <div className="pointer-events-none absolute inset-x-0 -top-1 h-0.5 bg-[#8ab4f8]" />}
            {index === cues.length - 1 && insertion === cues.length && <div className="pointer-events-none absolute inset-x-0 -bottom-0.5 h-0.5 bg-[#8ab4f8]" />}
            <button type="button" aria-label={`キュー ${index + 1} を並び替え`} title="ドラッグ、または ↑／↓で移動"
              aria-describedby="cue-sort-hint"
              className="grid min-h-11 w-9 shrink-0 touch-none cursor-grab place-items-center rounded-lg text-[#a1a1aa] hover:bg-[#202026] focus-visible:outline-2 focus-visible:outline-[#8ab4f8] active:cursor-grabbing"
              onPointerDown={event => {
                if (!event.isPrimary || event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { id: cue.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false, frame: 0 };
              }}
              onPointerMove={event => {
                const state = drag.current;
                if (!state || state.pointerId !== event.pointerId) return;
                if (!state.active && Math.hypot(state.x - event.clientX, state.y - event.clientY) < 8) return;
                state.x = event.clientX;
                state.y = event.clientY;
                if (!state.active) {
                  state.active = true;
                  setDragging(cue.id);
                  state.frame = requestAnimationFrame(trackDrag);
                }
              }}
              onPointerUp={finishDrag}
              onPointerCancel={clearDrag}
              onLostPointerCapture={clearDrag}
              onKeyDown={event => {
                if (event.key === ' ') event.stopPropagation();
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                event.preventDefault();
                event.stopPropagation();
                onMove(cue.id, index + (event.key === 'ArrowUp' ? -1 : 1));
              }}>
              <GripVertical size={16} aria-hidden="true" />
            </button>
            <button type="button" aria-label={`キュー ${index + 1} を次に実行`} aria-current={active ? 'step' : undefined}
              onClick={() => onSelect(index)} onKeyDown={event => { if (event.key === ' ') event.stopPropagation(); }}
              className={`grid min-h-9 w-8 shrink-0 place-items-center rounded-md font-mono text-xs ${active ? 'bg-[#f59e8b] text-black' : 'bg-[#202026] text-[#a1a1aa] hover:text-white'}`}>
              {index + 1}
            </button>
            <input aria-label={`キュー ${index + 1} の名前`} type="text" value={cue.label}
              onChange={event => onRename(cue.id, event.target.value)}
              className="min-w-0 flex-1 rounded bg-transparent px-1 py-2 text-xs font-bold text-[#d4d4d8] focus-visible:outline-2 focus-visible:outline-[#8ab4f8]" />
            <button type="button" aria-label={`キュー ${index + 1} を削除`} onClick={() => onRemove(index)}
              onKeyDown={event => { if (event.key === ' ') event.stopPropagation(); }}
              className="grid min-h-11 w-8 shrink-0 place-items-center rounded-lg text-[#a1a1aa] hover:bg-red-500/20 hover:text-red-400">
              <Trash2 size={13} aria-hidden="true" />
            </button>
          </div>
        );
      })}
      <span id="cue-sort-hint" className="sr-only">ドラッグ、または上下矢印キーで順番を変更</span>
    </div>
  );
}
