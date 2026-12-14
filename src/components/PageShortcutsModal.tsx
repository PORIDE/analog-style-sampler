import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { defaultPageShortcuts, pageShortcutKeys } from '../pageShortcuts';

interface Props {
  value: typeof defaultPageShortcuts;
  onSave: (value: typeof defaultPageShortcuts) => boolean;
  onClose: () => void;
}

const keyLabels: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };

export function PageShortcutsModal({ value, onSave, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(value);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const duplicate = draft.previous === draft.next;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="page-shortcuts-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="m-auto w-[min(24rem,calc(100%-2rem))] max-h-[calc(100%-2rem)] overflow-y-auto rounded-xl border border-[#3f3f46] bg-[#16161a] p-4 text-white shadow-2xl backdrop:bg-black/80"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="page-shortcuts-title" className="text-sm font-bold">ページ切り替えキー</h2>
        <button type="button" aria-label="閉じる" onClick={onClose} className="grid size-11 place-items-center rounded-lg text-[#a1a1aa] hover:bg-[#202026] hover:text-white">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!duplicate && onSave(draft)) onClose();
        else if (!duplicate) setStorageUnavailable(true);
      }} className="space-y-3">
        {([['previous', '前のページ'], ['next', '次のページ']] as const).map(([field, label]) => (
          <label key={field} className="flex items-center justify-between gap-2 text-sm">
            {label}
            <select
              value={draft[field]}
              onChange={(event) => { setDraft({ ...draft, [field]: event.target.value }); setStorageUnavailable(false); }}
              className="min-h-11 w-36 rounded-lg border border-[#3f3f46] bg-[#0a0a0c] px-3"
            >
              {pageShortcutKeys.map(key => <option key={key} value={key}>{keyLabels[key] ?? key}</option>)}
            </select>
          </label>
        ))}
        {duplicate && <p role="status" className="text-xs text-[#f59e8b]">前と次には別のキーを選んでください。</p>}
        {storageUnavailable && <p role="status" className="text-xs text-[#f59e8b]">設定はこの画面を開いている間だけ有効です。</p>}
        <div className="flex justify-between gap-2">
          <button type="button" onClick={() => { setDraft(defaultPageShortcuts); setStorageUnavailable(false); }} className="min-h-11 rounded-lg px-2 text-xs text-[#a1a1aa] hover:text-white">初期値に戻す</button>
          <button type="submit" disabled={duplicate} className="min-h-11 rounded-lg bg-[#8ab4f8] px-4 text-xs font-bold text-black disabled:opacity-40">保存</button>
        </div>
      </form>
    </dialog>
  );
}
