import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Sparkles,
  Star,
  XCircle,
} from 'lucide-react';
import { Rating, type Grade } from '../../db/fsrs';
import {
  calculateStarChange,
  MAX_STARS,
} from '../../engine/masteryEngine';
import {
  buildMultipleChoiceOptions,
  type MultipleChoiceOption,
} from '../../engine/sessionManager';
import { useAudio } from '../../hooks/useAudio';
import type {
  CardSource,
  FuriganaMode,
  VocabItem,
} from '../../types/curriculum';
import { AudioButton } from '../AudioButton';
import { FuriganaText } from '../FuriganaText';

export interface MultipleChoiceRateMeta {
  responseTimeMs: number;
  firstTryCorrect: boolean;
}

export interface MultipleChoiceProps {
  item: VocabItem;
  pool: VocabItem[];
  showFurigana: FuriganaMode;
  autoPlayAudio?: boolean;
  speechRate?: number;
  currentStars: number;
  source: CardSource;
  disableEnterAdvance?: boolean;
  intervals: Record<Grade, string>;
  hasLocalAI: boolean;
  canExplainGrammar?: boolean;
  onExplainGrammar?: (item: VocabItem) => void;
  onAnswer: (rating: Grade, meta: MultipleChoiceRateMeta) => void;
  onAdvance: (overrideRating?: Grade) => void;
}

const SOURCE_BADGES: Record<CardSource, { label: string; classes: string }> = {
  daily: {
    label: 'Daily',
    classes: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  },
  'past-unmastered': {
    label: 'Past Review',
    classes: 'bg-amber-50 text-amber-700 ring-amber-200',
  },
  mastered: {
    label: 'Mastered',
    classes: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  },
  'spot-check': {
    label: 'Spot-check',
    classes: 'bg-teal-50 text-teal-700 ring-teal-200',
  },
  future: {
    label: 'Future',
    classes: 'bg-violet-50 text-violet-700 ring-violet-200',
  },
};

export function MultipleChoice({
  item,
  pool,
  showFurigana,
  autoPlayAudio = true,
  speechRate = 1.0,
  currentStars,
  source,
  disableEnterAdvance = false,
  intervals,
  hasLocalAI,
  canExplainGrammar,
  onExplainGrammar,
  onAnswer,
  onAdvance,
}: MultipleChoiceProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const shownAtRef = useRef<number>(Date.now());
  const responseTimeRef = useRef<number | null>(null);
  const { play, stop, playingId, isSupported } = useAudio();
  const slowRate = Math.max(0.55, Math.min(0.75, speechRate * 0.72));

  const autoPlayConfigRef = useRef({
    autoPlayAudio,
    speechRate,
    isSupported,
    kanji: item.kanji,
    audioFile: item.audioFile,
  });
  autoPlayConfigRef.current = {
    autoPlayAudio,
    speechRate,
    isSupported,
    kanji: item.kanji,
    audioFile: item.audioFile,
  };

  useEffect(() => {
    const cfg = autoPlayConfigRef.current;
    if (cfg.autoPlayAudio && cfg.isSupported) {
      play(cfg.kanji, {
        audioFile: cfg.audioFile,
        rate: cfg.speechRate,
        id: 'word',
      });
    }
    return () => {
      stop();
    };
  }, [item.id, play, stop]);

  const options: MultipleChoiceOption[] = useMemo(
    () => buildMultipleChoiceOptions(item, pool, 'jp-to-en'),
    [item, pool],
  );

  const selectedOption = options.find((opt) => opt.id === selectedId) ?? null;
  const isAnswered = selectedOption !== null;
  const isCorrect = selectedOption?.isCorrect ?? false;
  const isWrong = isAnswered && !isCorrect;

  const starChange = useMemo(() => {
    if (!isAnswered) return null;
    return calculateStarChange(currentStars, {
      isCorrect,
      responseTimeMs: responseTimeRef.current ?? undefined,
    });
  }, [currentStars, isAnswered, isCorrect]);

  const displayedStars = starChange ? starChange.nextStars : currentStars;

  const handleSelectOption = (optionId: string) => {
    if (isAnswered) return;
    const elapsedMs = Date.now() - shownAtRef.current;
    responseTimeRef.current = elapsedMs;
    setSelectedId(optionId);

    const chosen = options.find((opt) => opt.id === optionId);
    const correct = chosen?.isCorrect ?? false;
    const sc = calculateStarChange(currentStars, {
      isCorrect: correct,
      responseTimeMs: elapsedMs,
    });
    const initialRating: Grade = !correct
      ? Rating.Again
      : sc.isQuick
        ? Rating.Easy
        : Rating.Good;

    onAnswer(initialRating, {
      responseTimeMs: elapsedMs,
      firstTryCorrect: correct,
    });
  };

  useEffect(() => {
    if (!isAnswered || disableEnterAdvance || !starChange) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      event.preventDefault();
      onAdvance();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAnswered, disableEnterAdvance, starChange, onAdvance]);

  const sourceBadge = SOURCE_BADGES[source];

  return (
    <div className="flex flex-col gap-5">
      {/* Prompt Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
              {item.jlpt}
            </span>
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${sourceBadge.classes}`}
            >
              {sourceBadge.label}
            </span>
          </div>

          {/* 0-3 Mastery Stars */}
          <div className="flex items-center gap-1.5">
            {starChange && (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  starChange.justMastered
                    ? 'bg-amber-100 text-amber-800'
                    : starChange.delta === 2
                      ? 'bg-sky-100 text-sky-800'
                      : starChange.delta === 1
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-rose-100 text-rose-800'
                }`}
              >
                {starChange.justMastered
                  ? '★★★ Mastered!'
                  : starChange.delta === 2
                    ? '+2 ★ Quick!'
                    : starChange.delta === 1
                      ? '+1 ★'
                      : '−1 ★'}
              </span>
            )}
            <div
              className="flex items-center gap-0.5"
              aria-label={`${displayedStars} of ${MAX_STARS} mastery stars`}
            >
              {Array.from({ length: MAX_STARS }, (_, idx) => (
                <Star
                  key={idx}
                  className={`h-4 w-4 transition-transform ${
                    idx < displayedStars
                      ? 'fill-amber-400 text-amber-400'
                      : 'text-slate-200'
                  }`}
                />
              ))}
            </div>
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
          {isSupported && (
            <div className="mt-4 flex items-center justify-center gap-2">
              <AudioButton
                variant="normal"
                label="Listen"
                isPlaying={playingId === 'word'}
                ariaLabel={`Listen to ${item.kanji}`}
                onClick={() =>
                  playingId === 'word'
                    ? stop()
                    : play(item.kanji, {
                        audioFile: item.audioFile,
                        rate: speechRate,
                        id: 'word',
                      })
                }
              />
              <AudioButton
                variant="slow"
                label="Slow"
                isPlaying={playingId === 'word-slow'}
                ariaLabel={`Listen slowly to ${item.kanji}`}
                onClick={() =>
                  playingId === 'word-slow'
                    ? stop()
                    : play(item.kanji, {
                        audioFile: item.audioFile,
                        rate: slowRate,
                        id: 'word-slow',
                      })
                }
              />
            </div>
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
              onClick={() => handleSelectOption(option.id)}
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

      {/* Answer Feedback & Advance */}
      {isAnswered && starChange && (
        <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          {item.example && (
            <div className="rounded-xl bg-slate-50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Example
                </p>
                {isSupported && (
                  <div className="flex items-center gap-1.5">
                    <AudioButton
                      size="sm"
                      variant="normal"
                      label="Listen"
                      isPlaying={playingId === 'example'}
                      ariaLabel="Listen to example sentence"
                      onClick={() =>
                        playingId === 'example'
                          ? stop()
                          : play(item.example!.jp, {
                              rate: speechRate,
                              id: 'example',
                            })
                      }
                    />
                    <AudioButton
                      size="sm"
                      variant="slow"
                      label="Slow"
                      isPlaying={playingId === 'example-slow'}
                      ariaLabel="Listen slowly to example sentence"
                      onClick={() =>
                        playingId === 'example-slow'
                          ? stop()
                          : play(item.example!.jp, {
                              rate: slowRate,
                              id: 'example-slow',
                            })
                      }
                    />
                  </div>
                )}
              </div>
              <p className="mt-1.5 text-base font-medium text-slate-900">
                <FuriganaText
                  segments={item.example.segments}
                  mode={showFurigana}
                  isError={isWrong}
                />
              </p>
              <p className="mt-1 text-sm text-slate-600">{item.example.en}</p>
            </div>
          )}

          {(canExplainGrammar ?? hasLocalAI) && onExplainGrammar && (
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
            starChange.isQuick ? (
              <button
                type="button"
                onClick={() => onAdvance()}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-sky-700 active:scale-[0.99]"
              >
                <span>
                  Next Card (+2 ★ · Quick · {intervals[Rating.Easy]})
                </span>
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => onAdvance()}
                  className="flex min-h-[48px] flex-col items-center justify-center rounded-xl bg-emerald-600 px-4 py-2 text-white shadow-sm hover:bg-emerald-700 active:scale-[0.99]"
                >
                  <span className="text-sm font-semibold">Next (+1 ★)</span>
                  <span className="text-[11px] text-emerald-100">
                    {intervals[Rating.Good]}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onAdvance(Rating.Easy)}
                  className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-sky-300 bg-sky-50 px-4 py-2 text-sky-900 hover:bg-sky-100 active:scale-[0.99]"
                >
                  <span className="text-sm font-semibold">
                    Too Easy (+2 ★)
                  </span>
                  <span className="text-[11px] text-sky-700">
                    {intervals[Rating.Easy]}
                  </span>
                </button>
              </div>
            )
          ) : (
            <button
              type="button"
              onClick={() => onAdvance()}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-rose-700 active:scale-[0.99]"
            >
              <span>Next Card (−1 ★ · {intervals[Rating.Again]})</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
