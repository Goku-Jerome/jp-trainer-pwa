import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Lightbulb,
  Play,
  Square,
  Volume2,
} from 'lucide-react';
import { AudioButton } from '../AudioButton';
import { useAudio } from '../../hooks/useAudio';
import type { JlptLevel } from '../../types/curriculum';
import type { SampleDialogue } from '../../types/precomputed';

export interface SampleDialogueViewerProps {
  dialogues: SampleDialogue[];
  isLoading: boolean;
  speechRate: number;
}

type LevelFilter = 'ALL' | JlptLevel;

export function SampleDialogueViewer({
  dialogues,
  isLoading,
  speechRate,
}: SampleDialogueViewerProps) {
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('ALL');
  const [selected, setSelected] = useState<SampleDialogue | null>(null);
  const [showReading, setShowReading] = useState(true);
  const [showEnglish, setShowEnglish] = useState(true);
  const [sequenceIdx, setSequenceIdx] = useState<number | null>(null);

  const slowRate = Math.max(0.55, Math.min(0.75, speechRate * 0.72));
  const {
    play,
    stop: stopAudio,
    playingId,
    isSupported: isAudioSupported,
  } = useAudio();

  const timerRef = useRef<number | null>(null);
  const prevPlayingIdRef = useRef<string | null>(null);

  const clearPendingAdvance = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearPendingAdvance();
    };
  }, []);

  // Sequentially play dialogue turns during "Play Full Dialogue" shadowing mode
  useEffect(() => {
    if (sequenceIdx === null || !selected) {
      prevPlayingIdRef.current = playingId;
      return;
    }

    const expectedId = `seq-turn-${sequenceIdx}`;
    const wasThisTurn = prevPlayingIdRef.current === expectedId;
    prevPlayingIdRef.current = playingId;

    if (wasThisTurn && playingId === null) {
      const nextIdx = sequenceIdx + 1;
      if (nextIdx >= selected.turns.length) {
        setSequenceIdx(null);
        return;
      }
      clearPendingAdvance();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const nextTurn = selected.turns[nextIdx];
        if (!nextTurn) {
          setSequenceIdx(null);
          return;
        }
        setSequenceIdx(nextIdx);
        play(nextTurn.jp, { rate: speechRate, id: `seq-turn-${nextIdx}` });
      }, 450);
    }
  }, [playingId, sequenceIdx, selected, play, speechRate]);

  const stopSequence = () => {
    clearPendingAdvance();
    setSequenceIdx(null);
    stopAudio();
  };

  const startSequence = () => {
    if (!selected || selected.turns.length === 0 || !isAudioSupported) {
      return;
    }
    clearPendingAdvance();
    setSequenceIdx(0);
    play(selected.turns[0].jp, { rate: speechRate, id: 'seq-turn-0' });
  };

  const filteredDialogues = useMemo(() => {
    if (levelFilter === 'ALL') return dialogues;
    return dialogues.filter((d) => d.jlpt === levelFilter);
  }, [dialogues, levelFilter]);

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm">
        Loading sample dialogues…
      </div>
    );
  }

  if (!selected) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">
            Listen &amp; shadow complete travel conversations with full kana readings and vocabulary notes.
          </p>
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            {(['ALL', 'N5', 'N4', 'N3'] as LevelFilter[]).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevelFilter(lvl)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  levelFilter === lvl
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lvl === 'ALL' ? 'All' : lvl}
              </button>
            ))}
          </div>
        </div>

        {filteredDialogues.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
            <p className="font-semibold text-slate-900">
              No {levelFilter === 'ALL' ? '' : `${levelFilter} `}sample dialogues available yet
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Run <code className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-800">npm run precompute:ai -- --tasks samples</code> on your GPU PC (see{' '}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-800">docs/PRECOMPUTE_GUIDE.md</code>).
            </p>
          </div>
        ) : (
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {filteredDialogues.map((dlg) => (
              <button
                key={dlg.id}
                type="button"
                onClick={() => {
                  stopSequence();
                  setSelected(dlg);
                }}
                className="flex flex-col items-start gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-indigo-300 hover:bg-indigo-50/40 active:scale-[0.99]"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                    <BookOpen className="h-5 w-5" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      {dlg.jlpt}
                    </span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                        dlg.source === 'ollama'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {dlg.source === 'ollama' ? 'Precomputed' : 'Starter'}
                    </span>
                  </div>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {dlg.title}
                  </h3>
                  <p className="text-xs text-slate-400">{dlg.titleJp}</p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    {dlg.summary}
                  </p>
                  <p className="mt-1.5 text-[11px] text-slate-400">
                    {dlg.turns.length} turns · {dlg.model}
                  </p>
                </div>
              </button>
            ))}
          </section>
        )}
      </div>
    );
  }

  const isSequencing = sequenceIdx !== null;

  return (
    <div className="flex flex-col gap-3">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            stopSequence();
            setSelected(null);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Dialogues
        </button>

        <div className="min-w-0 text-center">
          <div className="flex items-center justify-center gap-1.5">
            <h2 className="truncate text-sm font-bold text-slate-900">
              {selected.title}
            </h2>
            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
              {selected.jlpt}
            </span>
          </div>
          <p className="truncate text-xs text-slate-500">{selected.titleJp}</p>
        </div>

        {isAudioSupported ? (
          isSequencing ? (
            <button
              type="button"
              onClick={stopSequence}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={startSequence}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Play All
            </button>
          )
        ) : (
          <span />
        )}
      </div>

      {/* Toggles */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setShowReading((prev) => !prev)}
          aria-pressed={showReading}
          className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
            showReading
              ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          Show Reading
        </button>
        <button
          type="button"
          onClick={() => setShowEnglish((prev) => !prev)}
          aria-pressed={showEnglish}
          className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
            showEnglish
              ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          Show English
        </button>
      </div>

      {/* Key Vocabulary Chips */}
      {selected.keyVocab.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Key Vocabulary
          </h3>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {selected.keyVocab.map((kv, idx) => {
              const chipId = `sample-kv-${idx}`;
              const isChipPlaying = playingId === chipId;
              return (
                <button
                  key={`${kv.jp}-${idx}`}
                  type="button"
                  disabled={!isAudioSupported}
                  onClick={() => {
                    stopSequence();
                    if (!isChipPlaying) {
                      play(kv.jp, { rate: speechRate, id: chipId });
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${
                    isChipPlaying
                      ? 'border-indigo-400 bg-indigo-100 text-indigo-900'
                      : 'border-indigo-100 bg-indigo-50 text-indigo-800 hover:border-indigo-300'
                  }`}
                >
                  <span className="font-semibold">{kv.jp}</span>
                  {showReading && kv.reading !== kv.jp && (
                    <span className="text-indigo-600">({kv.reading})</span>
                  )}
                  {showEnglish && (
                    <span className="text-slate-600">— {kv.en}</span>
                  )}
                  {isAudioSupported &&
                    (isChipPlaying ? (
                      <Square className="h-2.5 w-2.5 fill-current" />
                    ) : (
                      <Volume2 className="h-3 w-3 opacity-70" />
                    ))}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Turns */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-100/70 p-4">
        {selected.turns.map((turn, idx) => {
          const isPartner = turn.speaker === 'partner';
          const turnId = `sample-turn-${idx}`;
          const seqTurnId = `seq-turn-${idx}`;
          const isActiveSeq = sequenceIdx === idx;
          const isNormalPlaying =
            playingId === turnId || playingId === seqTurnId;

          return (
            <div
              key={turnId}
              className={`flex ${isPartner ? 'justify-start' : 'justify-end'}`}
            >
              <div
                className={`max-w-[92%] space-y-1.5 rounded-2xl px-4 py-3 shadow-sm transition ${
                  isPartner
                    ? 'rounded-bl-sm border border-slate-200 bg-white'
                    : 'rounded-br-sm border border-indigo-200 bg-indigo-50'
                } ${isActiveSeq ? 'ring-2 ring-indigo-500' : ''}`}
              >
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {isPartner ? 'Partner' : 'Learner'}
                </p>
                <p className="text-base font-medium leading-relaxed text-slate-900">
                  {turn.jp}
                </p>
                {showReading && turn.reading && turn.reading !== turn.jp && (
                  <p className="text-xs text-slate-500">{turn.reading}</p>
                )}
                {showEnglish && (
                  <p className="text-sm text-slate-600">{turn.en}</p>
                )}
                {turn.note && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>{turn.note}</span>
                  </div>
                )}
                {isAudioSupported && (
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <AudioButton
                      size="sm"
                      variant="normal"
                      label="Listen"
                      isPlaying={isNormalPlaying}
                      ariaLabel="Listen to line"
                      onClick={() => {
                        stopSequence();
                        if (!isNormalPlaying) {
                          play(turn.jp, { rate: speechRate, id: turnId });
                        }
                      }}
                    />
                    <AudioButton
                      size="sm"
                      variant="slow"
                      label="Slow"
                      isPlaying={playingId === `${turnId}-slow`}
                      ariaLabel="Listen slowly to line"
                      onClick={() => {
                        stopSequence();
                        if (playingId !== `${turnId}-slow`) {
                          play(turn.jp, {
                            rate: slowRate,
                            id: `${turnId}-slow`,
                          });
                        }
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
