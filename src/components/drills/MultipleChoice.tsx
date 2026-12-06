import { useMemo, useState } from 'react';
import { CheckCircle2, RotateCcw, Sparkles, XCircle } from 'lucide-react';
import { Rating, type Grade } from '../../db/fsrs';
import {
  buildMultipleChoiceOptions,
  type MultipleChoiceOption,
} from '../../engine/sessionManager';
import type { FuriganaMode, VocabItem } from '../../types/curriculum';
import { FuriganaText } from '../FuriganaText';

export interface MultipleChoiceProps {
  item: VocabItem;
  pool: VocabItem[];
  showFurigana: FuriganaMode;
  intervals: Record<Grade, string>;
  hasLocalAI: boolean;
  onExplainGrammar?: (item: VocabItem) => void;
  onRate: (rating: Grade) => void;
}

export function MultipleChoice({
  item,
  pool,
  showFurigana,
  intervals,
  hasLocalAI,
  onExplainGrammar,
  onRate,
}: MultipleChoiceProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const options: MultipleChoiceOption[] = useMemo(
    () => buildMultipleChoiceOptions(item, pool, 'jp-to-en'),
    [item, pool],
  );

  const selectedOption = options.find((opt) => opt.id === selectedId) ?? null;
  const isAnswered = selectedOption !== null;
  const isCorrect = selectedOption?.isCorrect ?? false;
  const isWrong = isAnswered && !isCorrect;

  return (
    <div className="flex flex-col gap-5">
      {/* Prompt Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
            {item.jlpt}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {item.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>

        <div className="py-4 text-center">
          <div className="text-4xl font-bold tracking-wide text-slate-900 sm:text-5xl">
            <FuriganaText
              segments={item.segments}
              mode={showFurigana}
              isError={isWrong}
            />
          </div>
          {isAnswered && (
            <p className="mt-2 text-sm font-medium text-slate-500">
              {item.reading}
            </p>
          )}
        </div>
      </div>

      {/* 4 Multiple Choice Options */}
      <div className="grid grid-cols-1 gap-2.5">
        {options.map((option) => {
          const isChosen = option.id === selectedId;
          let buttonStyle =
            'border-slate-200 bg-white text-slate-800 hover:border-indigo-300 hover:bg-indigo-50/50 active:scale-[0.99]';

          if (isAnswered) {
            if (option.isCorrect) {
              buttonStyle =
                'border-emerald-500 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-500';
            } else if (isChosen && !option.isCorrect) {
              buttonStyle =
                'border-rose-500 bg-rose-50 text-rose-900 ring-1 ring-rose-500';
            } else {
              buttonStyle = 'border-slate-200 bg-slate-50 text-slate-400';
            }
          }

          return (
            <button
              key={option.id}
              type="button"
              disabled={isAnswered}
              onClick={() => setSelectedId(option.id)}
              className={`flex min-h-[52px] w-full items-center justify-between rounded-xl border px-4 py-3 text-left text-base font-medium transition ${buttonStyle}`}
            >
              <span>{option.label}</span>
              {isAnswered && option.isCorrect && (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
              )}
              {isAnswered && isChosen && !option.isCorrect && (
                <XCircle className="h-5 w-5 shrink-0 text-rose-600" />
              )}
            </button>
          );
        })}
      </div>

      {/* Answer Feedback & FSRS Grading */}
      {isAnswered && (
        <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          {item.example && (
            <div className="rounded-xl bg-slate-50 p-3.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Example
              </p>
              <p className="mt-1 text-base font-medium text-slate-900">
                <FuriganaText
                  segments={item.example.segments}
                  mode={showFurigana}
                  isError={isWrong}
                />
              </p>
              <p className="mt-1 text-sm text-slate-600">{item.example.en}</p>
            </div>
          )}

          {hasLocalAI && onExplainGrammar && (
            <button
              type="button"
              onClick={() => onExplainGrammar(item)}
              className="inline-flex items-center justify-center gap-1.5 self-start rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Explain Grammar
            </button>
          )}

          {isCorrect ? (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onRate(Rating.Good)}
                className="flex min-h-[48px] flex-col items-center justify-center rounded-xl bg-emerald-600 px-4 py-2 text-white shadow-sm hover:bg-emerald-700 active:scale-[0.99]"
              >
                <span className="text-sm font-semibold">Good</span>
                <span className="text-[11px] text-emerald-100">
                  {intervals[Rating.Good]}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onRate(Rating.Easy)}
                className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-sky-300 bg-sky-50 px-4 py-2 text-sky-900 hover:bg-sky-100 active:scale-[0.99]"
              >
                <span className="text-sm font-semibold">Easy</span>
                <span className="text-[11px] text-sky-700">
                  {intervals[Rating.Easy]}
                </span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onRate(Rating.Again)}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-rose-700 active:scale-[0.99]"
            >
              <RotateCcw className="h-4 w-4" />
              Again — Re-queue Card ({intervals[Rating.Again]})
            </button>
          )}
        </div>
      )}
    </div>
  );
}
