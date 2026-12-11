import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
} from 'react';
import {
  ArrowLeft,
  BedDouble,
  Bot,
  CheckCircle2,
  HelpCircle,
  Lightbulb,
  MapPin,
  RotateCcw,
  Send,
  Shirt,
  Store,
  TrainFront,
  UtensilsCrossed,
} from 'lucide-react';
import { toKana } from 'wanakana';
import { AudioButton } from '../AudioButton';
import { recordCompletedConversation } from '../../db/database';
import { matchUserIntent } from '../../engine/intentMatcher';
import { useAudio } from '../../hooks/useAudio';
import type { JlptLevel } from '../../types/curriculum';
import type {
  BranchingTree,
  ChoiceQuality,
  TreeChoice,
} from '../../types/precomputed';

export interface BranchingConversationProps {
  mode: 'branching' | 'guided';
  trees: BranchingTree[];
  isLoading: boolean;
  speechRate: number;
}

interface TurnEntry {
  id: string;
  role: 'partner' | 'learner';
  jp: string;
  reading?: string;
  en?: string;
  tip?: string | null;
  quality?: ChoiceQuality;
  typedInput?: string;
}

type LevelFilter = 'ALL' | JlptLevel;

const SCENARIO_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  'train-ticket': TrainFront,
  restaurant: UtensilsCrossed,
  hotel: BedDouble,
  konbini: Store,
  directions: MapPin,
  shopping: Shirt,
};

const QUALITY_BADGE: Record<
  ChoiceQuality,
  { label: string; classes: string } | null
> = {
  natural: null,
  alternative: {
    label: 'Alternative',
    classes: 'bg-sky-50 text-sky-700 ring-sky-200',
  },
  mistake: {
    label: 'Practice Mistake',
    classes: 'bg-amber-50 text-amber-800 ring-amber-200',
  },
};

export function BranchingConversation({
  mode,
  trees,
  isLoading,
  speechRate,
}: BranchingConversationProps) {
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('ALL');
  const [selectedTree, setSelectedTree] = useState<BranchingTree | null>(null);
  const [currentNodeId, setCurrentNodeId] = useState<string>('');
  const [history, setHistory] = useState<TurnEntry[]>([]);
  const [showEnglish, setShowEnglish] = useState(true);
  const [showReadings, setShowReadings] = useState(true);
  const [romajiMode, setRomajiMode] = useState(false);
  const [showHints, setShowHints] = useState(false);
  const [draft, setDraft] = useState('');
  const [suggestedChoices, setSuggestedChoices] = useState<TreeChoice[]>([]);
  const [noMatchInput, setNoMatchInput] = useState<string | null>(null);

  const slowRate = Math.max(0.55, Math.min(0.75, speechRate * 0.72));
  const {
    play,
    stop: stopAudio,
    playingId,
    isSupported: isAudioSupported,
  } = useAudio();

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const completedTreeRunRef = useRef(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [history, suggestedChoices]);

  // Clear low-confidence prompt when switching between Branching and Guided modes
  useEffect(() => {
    setSuggestedChoices([]);
    setNoMatchInput(null);
  }, [mode]);

  const filteredTrees = useMemo(() => {
    if (levelFilter === 'ALL') return trees;
    return trees.filter((t) => t.jlpt === levelFilter);
  }, [trees, levelFilter]);

  const startTree = (tree: BranchingTree) => {
    stopAudio();
    completedTreeRunRef.current = false;
    const rootNode = tree.nodes[tree.rootNodeId];
    setSelectedTree(tree);
    setCurrentNodeId(tree.rootNodeId);
    setDraft('');
    setSuggestedChoices([]);
    setNoMatchInput(null);
    setShowHints(false);

    if (rootNode) {
      setHistory([
        {
          id: `partner-${tree.rootNodeId}-0`,
          role: 'partner',
          jp: rootNode.jp,
          en: rootNode.en,
          tip: rootNode.tip,
        },
      ]);
    } else {
      setHistory([]);
    }
  };

  const handleBack = () => {
    stopAudio();
    completedTreeRunRef.current = false;
    setSelectedTree(null);
    setCurrentNodeId('');
    setHistory([]);
    setDraft('');
    setSuggestedChoices([]);
    setNoMatchInput(null);
  };

  const selectChoice = (choice: TreeChoice, typedInput?: string) => {
    if (!selectedTree) return;
    stopAudio();
    const nextNode = selectedTree.nodes[choice.nextNodeId];

    const learnerTurn: TurnEntry = {
      id: `learner-${choice.id}-${history.length}`,
      role: 'learner',
      jp: choice.labelJp,
      reading: choice.labelReading,
      en: choice.labelEn,
      quality: choice.quality,
      typedInput,
    };

    const nextEntries: TurnEntry[] = [learnerTurn];
    if (nextNode) {
      nextEntries.push({
        id: `partner-${nextNode.id}-${history.length + 1}`,
        role: 'partner',
        jp: nextNode.jp,
        en: nextNode.en,
        tip: nextNode.tip,
      });
      setCurrentNodeId(nextNode.id);
    }

    setHistory((prev) => [...prev, ...nextEntries]);
    setDraft('');
    setSuggestedChoices([]);
    setNoMatchInput(null);
    setShowHints(false);

    const reachedEnd =
      !nextNode || nextNode.isTerminal || nextNode.choices.length === 0;
    if (reachedEnd && !completedTreeRunRef.current) {
      completedTreeRunRef.current = true;
      const allLearnerTurns = [...history, learnerTurn].filter(
        (entry) => entry.role === 'learner',
      );
      const mistakeChoices = allLearnerTurns.filter(
        (entry) => entry.quality === 'mistake',
      ).length;
      void recordCompletedConversation({
        scenarioId: selectedTree.scenarioId,
        mode,
        jlpt: selectedTree.jlpt,
        title: selectedTree.title,
        turnsCount: allLearnerTurns.length,
        mistakeChoices,
      });
    }
  };

  const currentNode = selectedTree
    ? selectedTree.nodes[currentNodeId]
    : undefined;

  const handleGuidedSubmit = () => {
    if (!currentNode || currentNode.isTerminal) return;
    const trimmed = draft.trim();
    if (!trimmed) return;

    const result = matchUserIntent(trimmed, currentNode.choices);
    if (result.matchedChoice) {
      selectChoice(result.matchedChoice, trimmed);
      return;
    }

    setNoMatchInput(trimmed);
    setSuggestedChoices(
      result.rankedChoices.slice(0, 3).map((entry) => entry.choice),
    );
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      handleGuidedSubmit();
    }
  };

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm">
        Loading offline conversation trees…
      </div>
    );
  }

  if (!selectedTree) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">
            {mode === 'branching'
              ? 'Choose replies at each turn to practice natural phrasing and mistake recovery offline.'
              : 'Type your response in Japanese, romaji, or English — matched locally to precomputed branches.'}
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

        {filteredTrees.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
            <p className="font-semibold text-slate-900">
              No {levelFilter === 'ALL' ? '' : `${levelFilter} `}branching trees available yet
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Run <code className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-800">npm run precompute:ai</code> on your GPU PC (see{' '}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-800">docs/PRECOMPUTE_GUIDE.md</code>) to generate trees for all scenarios and JLPT levels.
            </p>
          </div>
        ) : (
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {filteredTrees.map((tree) => {
              const Icon = SCENARIO_ICONS[tree.scenarioId] ?? Bot;
              const nodeCount = Object.keys(tree.nodes).length;
              return (
                <button
                  key={tree.id}
                  type="button"
                  onClick={() => startTree(tree)}
                  className="flex flex-col items-start gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-indigo-300 hover:bg-indigo-50/40 active:scale-[0.99]"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {tree.jlpt}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                          tree.source === 'ollama'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {tree.source === 'ollama' ? 'Precomputed' : 'Starter'}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="flex items-baseline gap-2">
                      <h3 className="text-sm font-semibold text-slate-900">
                        {tree.title}
                      </h3>
                      <span className="text-xs text-slate-400">
                        {tree.titleJp}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                      {tree.description}
                    </p>
                    <p className="mt-1.5 text-[11px] text-slate-400">
                      {nodeCount} dialogue nodes · {tree.model}
                    </p>
                  </div>
                </button>
              );
            })}
          </section>
        )}
      </div>
    );
  }

  const isTerminal = !currentNode || currentNode.isTerminal || currentNode.choices.length === 0;

  return (
    <div className="flex flex-col gap-3">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Scenarios
        </button>

        <div className="min-w-0 text-center">
          <div className="flex items-center justify-center gap-1.5">
            <h2 className="truncate text-sm font-bold text-slate-900">
              {selectedTree.title}
            </h2>
            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
              {selectedTree.jlpt}
            </span>
          </div>
          <p className="truncate text-xs text-slate-500">
            {selectedTree.titleJp}
          </p>
        </div>

        <button
          type="button"
          onClick={() => startTree(selectedTree)}
          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
          title="Restart conversation"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Restart
        </button>
      </div>

      {/* Toggle Chips */}
      <div className="flex flex-wrap items-center gap-2">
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
        <button
          type="button"
          onClick={() => setShowReadings((prev) => !prev)}
          aria-pressed={showReadings}
          className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
            showReadings
              ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          Show Reading
        </button>
        {mode === 'guided' && (
          <>
            <button
              type="button"
              onClick={() => setRomajiMode((prev) => !prev)}
              aria-pressed={romajiMode}
              className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                romajiMode
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              Romaji → かな
            </button>
            {!isTerminal && (
              <button
                type="button"
                onClick={() => setShowHints((prev) => !prev)}
                aria-pressed={showHints}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  showHints
                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <HelpCircle className="h-3.5 w-3.5" />
                Show Hints
              </button>
            )}
          </>
        )}
      </div>

      {/* Dialogue Transcript */}
      <div
        ref={scrollRef}
        className="flex max-h-[48vh] min-h-[32vh] flex-col gap-3 overflow-y-auto rounded-2xl border border-slate-200 bg-slate-100/70 p-4"
      >
        {history.map((turn) =>
          turn.role === 'learner' ? (
            <div key={turn.id} className="flex flex-col items-end gap-1">
              <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-indigo-600 px-4 py-2.5 text-white shadow-sm">
                <p className="text-sm font-medium">{turn.jp}</p>
                {showReadings && turn.reading && turn.reading !== turn.jp && (
                  <p className="mt-0.5 text-xs text-indigo-100">
                    {turn.reading}
                  </p>
                )}
                {showEnglish && turn.en && (
                  <p className="mt-1 text-xs text-indigo-100/90">{turn.en}</p>
                )}
                {turn.typedInput && turn.typedInput !== turn.jp && (
                  <p className="mt-1 border-t border-indigo-500/60 pt-1 text-[11px] text-indigo-200">
                    Matched from: “{turn.typedInput}”
                  </p>
                )}
              </div>
              {isAudioSupported && (
                <div className="flex items-center gap-1.5">
                  <AudioButton
                    size="sm"
                    variant="normal"
                    label="Listen"
                    isPlaying={playingId === turn.id}
                    ariaLabel="Listen to your reply"
                    onClick={() =>
                      playingId === turn.id
                        ? stopAudio()
                        : play(turn.jp, { rate: speechRate, id: turn.id })
                    }
                  />
                  <AudioButton
                    size="sm"
                    variant="slow"
                    label="Slow"
                    isPlaying={playingId === `${turn.id}-slow`}
                    ariaLabel="Listen slowly to your reply"
                    onClick={() =>
                      playingId === `${turn.id}-slow`
                        ? stopAudio()
                        : play(turn.jp, {
                            rate: slowRate,
                            id: `${turn.id}-slow`,
                          })
                    }
                  />
                </div>
              )}
            </div>
          ) : (
            <div key={turn.id} className="flex justify-start">
              <div className="max-w-[90%] space-y-2 rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-4 py-3 shadow-sm">
                <p className="whitespace-pre-wrap text-base font-medium leading-relaxed text-slate-900">
                  {turn.jp}
                </p>
                {showEnglish && turn.en && (
                  <p className="whitespace-pre-wrap text-sm text-slate-500">
                    {turn.en}
                  </p>
                )}
                {turn.tip && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span className="whitespace-pre-wrap">{turn.tip}</span>
                  </div>
                )}
                {isAudioSupported && (
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <AudioButton
                      size="sm"
                      variant="normal"
                      label="Listen"
                      isPlaying={playingId === turn.id}
                      ariaLabel="Listen to partner line"
                      onClick={() =>
                        playingId === turn.id
                          ? stopAudio()
                          : play(turn.jp, { rate: speechRate, id: turn.id })
                      }
                    />
                    <AudioButton
                      size="sm"
                      variant="slow"
                      label="Slow"
                      isPlaying={playingId === `${turn.id}-slow`}
                      ariaLabel="Listen slowly to partner line"
                      onClick={() =>
                        playingId === `${turn.id}-slow`
                          ? stopAudio()
                          : play(turn.jp, {
                              rate: slowRate,
                              id: `${turn.id}-slow`,
                            })
                      }
                    />
                  </div>
                )}
              </div>
            </div>
          ),
        )}
      </div>

      {/* Turn Controls */}
      {isTerminal ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            Conversation complete!
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => startTree(selectedTree)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Try Another Path
            </button>
            <button
              type="button"
              onClick={handleBack}
              className="rounded-xl border border-emerald-300 bg-white px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100/60"
            >
              Choose Scenario
            </button>
          </div>
        </div>
      ) : mode === 'branching' ? (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Choose your reply
          </p>
          <div className="grid grid-cols-1 gap-2">
            {currentNode.choices.map((choice) => {
              const badge = QUALITY_BADGE[choice.quality];
              const choiceAudioId = `choice-${choice.id}`;
              const choiceSlowId = `${choiceAudioId}-slow`;
              return (
                <div
                  key={choice.id}
                  className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs transition hover:border-indigo-300 hover:bg-indigo-50/40 sm:flex-row sm:items-center sm:justify-between"
                >
                  <button
                    type="button"
                    onClick={() => selectChoice(choice)}
                    className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left active:scale-[0.995]"
                  >
                    <div className="flex w-full items-start justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {choice.labelJp}
                      </span>
                      {badge && (
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${badge.classes}`}
                        >
                          {badge.label}
                        </span>
                      )}
                    </div>
                    {showReadings &&
                      choice.labelReading &&
                      choice.labelReading !== choice.labelJp && (
                        <span className="text-xs text-slate-500">
                          {choice.labelReading}
                        </span>
                      )}
                    {showEnglish && (
                      <span className="text-xs text-slate-600">
                        {choice.labelEn}
                      </span>
                    )}
                  </button>
                  {isAudioSupported && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <AudioButton
                        size="sm"
                        variant="normal"
                        label="Listen"
                        isPlaying={playingId === choiceAudioId}
                        ariaLabel={`Listen to reply ${choice.labelJp}`}
                        onClick={() =>
                          playingId === choiceAudioId
                            ? stopAudio()
                            : play(choice.labelJp, {
                                rate: speechRate,
                                id: choiceAudioId,
                              })
                        }
                      />
                      <AudioButton
                        size="sm"
                        variant="slow"
                        label="Slow"
                        isPlaying={playingId === choiceSlowId}
                        ariaLabel={`Listen slowly to reply ${choice.labelJp}`}
                        onClick={() =>
                          playingId === choiceSlowId
                            ? stopAudio()
                            : play(choice.labelJp, {
                                rate: slowRate,
                                id: choiceSlowId,
                              })
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {noMatchInput && suggestedChoices.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <p className="font-semibold">
                Could not confidently match “{noMatchInput}”. Try rephrasing or pick a branch:
              </p>
              <div className="mt-2 flex flex-col gap-1.5">
                {suggestedChoices.map((choice) => {
                  const suggestedAudioId = `suggested-${choice.id}`;
                  const suggestedSlowId = `${suggestedAudioId}-slow`;
                  return (
                    <div
                      key={choice.id}
                      className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-white px-3 py-2 hover:border-indigo-300 hover:bg-indigo-50/40 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <button
                        type="button"
                        onClick={() => selectChoice(choice)}
                        className="flex min-w-0 flex-1 flex-col items-start text-left"
                      >
                        <span className="font-semibold text-slate-900">
                          {choice.labelJp}
                        </span>
                        {showEnglish && (
                          <span className="text-[11px] text-slate-500">
                            {choice.labelEn}
                          </span>
                        )}
                      </button>
                      {isAudioSupported && (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <AudioButton
                            size="sm"
                            variant="normal"
                            label="Listen"
                            isPlaying={playingId === suggestedAudioId}
                            ariaLabel={`Listen to suggested reply ${choice.labelJp}`}
                            onClick={() =>
                              playingId === suggestedAudioId
                                ? stopAudio()
                                : play(choice.labelJp, {
                                    rate: speechRate,
                                    id: suggestedAudioId,
                                  })
                            }
                          />
                          <AudioButton
                            size="sm"
                            variant="slow"
                            label="Slow"
                            isPlaying={playingId === suggestedSlowId}
                            ariaLabel={`Listen slowly to suggested reply ${choice.labelJp}`}
                            onClick={() =>
                              playingId === suggestedSlowId
                                ? stopAudio()
                                : play(choice.labelJp, {
                                    rate: slowRate,
                                    id: suggestedSlowId,
                                  })
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {showHints && (
            <div className="rounded-2xl border border-slate-200 bg-white p-3 text-xs">
              <p className="font-semibold text-slate-700">
                Expected replies for this turn:
              </p>
              <div className="mt-2 flex flex-col gap-1.5">
                {currentNode.choices.map((choice) => {
                  const hintAudioId = `hint-${choice.id}`;
                  const hintSlowId = `${hintAudioId}-slow`;
                  return (
                    <div
                      key={choice.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 hover:bg-indigo-100/70"
                    >
                      <button
                        type="button"
                        onClick={() => selectChoice(choice)}
                        className="min-w-0 flex-1 text-left font-medium text-indigo-800"
                      >
                        {choice.labelJp}
                        {showEnglish ? ` (${choice.labelEn})` : ''}
                      </button>
                      {isAudioSupported && (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <AudioButton
                            size="sm"
                            variant="normal"
                            label="Listen"
                            isPlaying={playingId === hintAudioId}
                            ariaLabel={`Listen to hint ${choice.labelJp}`}
                            onClick={() =>
                              playingId === hintAudioId
                                ? stopAudio()
                                : play(choice.labelJp, {
                                    rate: speechRate,
                                    id: hintAudioId,
                                  })
                            }
                          />
                          <AudioButton
                            size="sm"
                            variant="slow"
                            label="Slow"
                            isPlaying={playingId === hintSlowId}
                            ariaLabel={`Listen slowly to hint ${choice.labelJp}`}
                            onClick={() =>
                              playingId === hintSlowId
                                ? stopAudio()
                                : play(choice.labelJp, {
                                    rate: slowRate,
                                    id: hintSlowId,
                                  })
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-sm">
            <textarea
              rows={2}
              value={draft}
              onChange={(e) =>
                setDraft(
                  romajiMode
                    ? toKana(e.target.value, { IMEMode: true })
                    : e.target.value,
                )
              }
              onKeyDown={handleKeyDown}
              placeholder="Reply in Japanese, romaji, or English (matched offline)…"
              className="min-w-0 w-full resize-none rounded-xl bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2">
              {isAudioSupported ? (
                <div className="flex items-center gap-1.5">
                  <AudioButton
                    size="sm"
                    variant="normal"
                    label="Listen"
                    disabled={!draft.trim()}
                    isPlaying={playingId === 'guided-draft'}
                    ariaLabel="Listen to your draft reply"
                    onClick={() =>
                      playingId === 'guided-draft'
                        ? stopAudio()
                        : play(draft.trim(), {
                            rate: speechRate,
                            id: 'guided-draft',
                          })
                    }
                  />
                  <AudioButton
                    size="sm"
                    variant="slow"
                    label="Slow"
                    disabled={!draft.trim()}
                    isPlaying={playingId === 'guided-draft-slow'}
                    ariaLabel="Listen slowly to your draft reply"
                    onClick={() =>
                      playingId === 'guided-draft-slow'
                        ? stopAudio()
                        : play(draft.trim(), {
                            rate: slowRate,
                            id: 'guided-draft-slow',
                          })
                    }
                  />
                </div>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={handleGuidedSubmit}
                disabled={!draft.trim()}
                className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
