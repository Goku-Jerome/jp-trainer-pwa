import { X } from 'lucide-react';
import type { VocabItem } from '../../types/curriculum';

export interface GrammarExplainDrawerProps {
  open: boolean;
  item: VocabItem | null;
  activeModel: string;
  onClose: () => void;
}

// Phase 3 placeholder: PC-only Ollama grammar explanation drawer.
export function GrammarExplainDrawer({
  open,
  item,
  activeModel,
  onClose,
}: GrammarExplainDrawerProps) {
  if (!open || !item) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center">
      <div className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Grammar Tutor ({activeModel || 'Local AI'})
            </h3>
            <p className="text-xs text-slate-500">
              {item.kanji} ({item.reading})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close grammar drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <p className="mt-4 text-sm text-slate-600">
          Interactive Ollama grammar explanations for{' '}
          <span className="font-medium text-slate-900">{item.kanji}</span> will
          be enabled in Phase 3.
        </p>
      </div>
    </div>
  );
}
