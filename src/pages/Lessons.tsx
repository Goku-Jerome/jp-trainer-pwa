import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  GraduationCap,
  RotateCcw,
  Send,
  Sparkles,
  Square,
} from 'lucide-react';
import { toKana } from 'wanakana';
import { AudioButton } from '../components/AudioButton';
import { SimpleMarkdown } from '../components/ai/SimpleMarkdown';
import {
  db,
  DEFAULT_SETTINGS,
  recordCompletedLesson,
  useDexieLiveQuery,
} from '../db/database';
import {
  checkJapaneseAnswer,
  type AnswerCheckResult,
} from '../engine/answerChecker';
import {
  assessLearnerForLessons,
  type LessonBlueprint,
  type RecommendedLesson,
} from '../engine/lessonPlanner';
import { loadAllDecks, subscribeDeckChanges } from '../engine/sessionManager';
import { useAudio } from '../hooks/useAudio';
import { useOllamaStream } from '../hooks/useOllamaStream';
import {
  buildGuidedLessonSystemPrompt,
  buildLessonKickoffPrompt,
  extractJapaneseForSpeech,
  LESSON_QUICK_ACTIONS,
  LESSON_STAGES,
  type LessonQuickAction,
  type LessonStage,
} from '../services/lessonPrompts';
import { stripThinking, type ChatMessage } from '../services/ollama';
import { loadPrecomputedLessons } from '../services/precomputedData';
import type { JlptLevel, VocabItem } from '../types/curriculum';
import type { PrecomputedLesson } from '../types/precomputed';

export interface LessonsProps {
  hasLocalAI: boolean;
  ollamaUrl: string;
  activeModel: string;
}

type LessonFilter = 'recommended' | JlptLevel;

interface LessonMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  hidden?: boolean;
}

interface ActiveLiveLesson {
  kind: 'live';
  blueprint: LessonBlueprint;
  customFocus?: string;
}

interface ActivePrecomputedLesson {
  kind: 'precomputed';
  lesson: PrecomputedLesson;
}

type ActiveLesson = ActiveLiveLesson | ActivePrecomputedLesson;

function makeId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const STAGE_INDEX: Record<LessonStage, number> = {
  Concept: 0,
  Examples: 1,
  Practice: 2,
  'Wrap-Up': 3,
};

export function Lessons({
  hasLocalAI,
  ollamaUrl,
  activeModel,
}: LessonsProps) {
  const canUseLiveAI = hasLocalAI && Boolean(activeModel);

  const [allVocab, setAllVocab] = useState<VocabItem[]>([]);
  const [precomputedLessons, setPrecomputedLessons] = useState<PrecomputedLesson[]>([]);
  const [deckVersion, setDeckVersion] = useState(0);

  const [filter, setFilter] = useState<LessonFilter>('recommended');
  const [showAssessmentDetails, setShowAssessmentDetails] = useState(false);
  const [customTopic, setCustomTopic] = useState('');

  const [activeLesson, setActiveLesson] = useState<ActiveLesson | null>(null);
  const [messages, setMessages] = useState<LessonMessage[]>([]);
  const [stage, setStage] = useState<LessonStage>('Concept');
  const [draft, setDraft] = useState('');
  const [romajiMode, setRomajiMode] = useState(false);
  const [lessonSaved, setLessonSaved] = useState(false);

  // State for optional future precomputed offline lessons
  const [preStepIdx, setPreStepIdx] = useState(0);
  const [revealedCheck, setRevealedCheck] = useState(false);
  const [checkDraft, setCheckDraft] = useState('');
  const [checkResult, setCheckResult] = useState<AnswerCheckResult | null>(null);
  const [selectedQuickChoiceIdx, setSelectedQuickChoiceIdx] = useState<
    number | null
  >(null);

  const cardStates = useDexieLiveQuery(() => db.cardStates.toArray(), [], []);
  const reviewLogs = useDexieLiveQuery(() => db.reviewLogs.toArray(), [], []);
  const completedConversations = useDexieLiveQuery(
    () => db.completedConversations.toArray(),
    [],
    [],
  );
  const completedLessons = useDexieLiveQuery(
    () => db.completedLessons.toArray(),
    [],
    [],
  );
  const settings = useDexieLiveQuery(
    () => db.settings.get('user'),
    [],
    DEFAULT_SETTINGS,
  );

  const speechRate = settings?.speechRate ?? DEFAULT_SETTINGS.speechRate;
  const slowRate = Math.max(0.55, Math.min(0.75, speechRate * 0.72));

  const {
    play,
    stop: stopAudio,
    playingId,
    isSupported: isAudioSupported,
  } = useAudio();
  const { streamingText, isStreaming, error, start, stop, clearError } =
    useOllamaStream(ollamaUrl, activeModel);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastRequestRef = useRef<{
    blueprint: LessonBlueprint;
    customFocus?: string;
    messages: LessonMessage[];
  } | null>(null);

  useEffect(() => {
    return subscribeDeckChanges(() => setDeckVersion((v) => v + 1));
  }, []);

  useEffect(() => {
    let active = true;
    loadAllDecks()
      .then((items) => {
        if (active) setAllVocab(items);
      })
      .catch(() => {
        // Leave vocab empty if deck loading fails
      });
    return () => {
      active = false;
    };
  }, [deckVersion]);

  useEffect(() => {
    let active = true;
    loadPrecomputedLessons()
      .then((loaded) => {
        if (active) setPrecomputedLessons(loaded);
      })
      .catch(() => {
        // Precomputed lessons are optional; fail silently
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, streamingText, error]);

  const effectiveSettings = settings ?? DEFAULT_SETTINGS;
  const assessment = useMemo(
    () =>
      assessLearnerForLessons({
        allVocab,
        cardStates,
        reviewLogs,
        completedConversations,
        completedLessons,
        adaptiveProfile: effectiveSettings.adaptive,
        precomputedLessons,
      }),
    [
      allVocab,
      cardStates,
      reviewLogs,
      completedConversations,
      completedLessons,
      effectiveSettings.adaptive,
      precomputedLessons,
    ],
  );

  const filteredLessons = useMemo(() => {
    if (filter === 'recommended') {
      return assessment.recommendedLessons;
    }
    return assessment.recommendedLessons.filter(
      (rec) => rec.blueprint.jlpt === filter,
    );
  }, [assessment.recommendedLessons, filter]);

  const runLessonTurn = useCallback(
    async (
      blueprint: LessonBlueprint,
      conversation: LessonMessage[],
      customFocus?: string,
    ) => {
      lastRequestRef.current = {
        blueprint,
        customFocus,
        messages: conversation,
      };

      const apiMessages: ChatMessage[] = [
        {
          role: 'system',
          content: buildGuidedLessonSystemPrompt(
            blueprint,
            assessment,
            customFocus,
          ),
        },
        ...conversation.map(({ role, content }) => ({ role, content })),
      ];

      const result = await start(apiMessages);
      if (result !== null) {
        const cleaned = stripThinking(result.text);
        if (cleaned) {
          setMessages([
            ...conversation,
            { id: makeId(), role: 'assistant', content: cleaned },
          ]);
        }
      }
    },
    [assessment, start],
  );

  const startLiveLesson = (
    blueprint: LessonBlueprint,
    customFocus?: string,
  ) => {
    if (!canUseLiveAI) return;
    stop();
    stopAudio();
    clearError();
    setActiveLesson({ kind: 'live', blueprint, customFocus });
    setStage('Concept');
    setDraft('');
    setLessonSaved(false);

    const initial: LessonMessage[] = [
      {
        id: makeId(),
        role: 'user',
        content: buildLessonKickoffPrompt(blueprint, customFocus),
        hidden: true,
      },
    ];
    setMessages(initial);
    void runLessonTurn(blueprint, initial, customFocus);
  };

  const startPrecomputedLesson = (lesson: PrecomputedLesson) => {
    stop();
    stopAudio();
    clearError();
    setActiveLesson({ kind: 'precomputed', lesson });
    setPreStepIdx(0);
    setRevealedCheck(false);
    setCheckDraft('');
    setCheckResult(null);
    setSelectedQuickChoiceIdx(null);
    setLessonSaved(false);
  };

  const handleStartCustomLesson = () => {
    const topic = customTopic.trim();
    if (!topic || !canUseLiveAI) return;
    const customBlueprint: LessonBlueprint = {
      id: `custom-${Date.now()}`,
      topicId: `custom-${topic.toLowerCase().slice(0, 24)}`,
      jlpt: assessment.assessedLevel,
      title: topic,
      titleJp: 'カスタムレッスン',
      summary: `In-depth lesson tailored to your ${assessment.assessedLevel} profile.`,
      grammarFocus: [topic],
      relatedScenarioIds: assessment.completedScenarioIds,
      estimatedMinutes: 15,
      targetTags: [],
    };
    setCustomTopic('');
    startLiveLesson(customBlueprint, topic);
  };

  const handleExitLesson = () => {
    stop();
    stopAudio();
    clearError();
    setActiveLesson(null);
    setMessages([]);
    setDraft('');
    setLessonSaved(false);
  };

  const sendLessonReply = (text: string, nextStage?: LessonStage) => {
    if (!activeLesson || activeLesson.kind !== 'live' || isStreaming) {
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    stopAudio();
    clearError();
    if (nextStage) {
      setStage(nextStage);
    }
    const nextMessages: LessonMessage[] = [
      ...messages,
      { id: makeId(), role: 'user', content: trimmed },
    ];
    setMessages(nextMessages);
    setDraft('');
    void runLessonTurn(
      activeLesson.blueprint,
      nextMessages,
      activeLesson.customFocus,
    );
  };

  const handleQuickAction = (action: LessonQuickAction) => {
    let targetStage = action.nextStage;
    if (action.id === 'next' && !targetStage) {
      const idx = STAGE_INDEX[stage];
      if (idx < LESSON_STAGES.length - 1) {
        targetStage = LESSON_STAGES[idx + 1];
      }
    }
    sendLessonReply(action.prompt, targetStage);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      sendLessonReply(draft);
    }
  };

  const handleRetry = () => {
    if (isStreaming || !lastRequestRef.current) return;
    clearError();
    const { blueprint, customFocus, messages: savedMessages } =
      lastRequestRef.current;
    void runLessonTurn(blueprint, savedMessages, customFocus);
  };

  const handleCompleteLiveLesson = async () => {
    if (!activeLesson || activeLesson.kind !== 'live' || lessonSaved) return;
    const learnerTurns = messages.filter((m) => m.role === 'user' && !m.hidden).length;
    await recordCompletedLesson({
      lessonId: activeLesson.blueprint.id,
      topicId: activeLesson.blueprint.topicId,
      title: activeLesson.blueprint.title,
      jlpt: activeLesson.blueprint.jlpt,
      source: 'ollama',
      model: activeModel,
      turnsCount: learnerTurns,
    });
    setLessonSaved(true);
  };

  const handleCompletePrecomputedLesson = async () => {
    if (!activeLesson || activeLesson.kind !== 'precomputed' || lessonSaved) return;
    await recordCompletedLesson({
      lessonId: activeLesson.lesson.id,
      topicId: activeLesson.lesson.topicId,
      title: activeLesson.lesson.title,
      jlpt: activeLesson.lesson.jlpt,
      source: 'precomputed',
      model: activeLesson.lesson.model,
      turnsCount: activeLesson.lesson.steps.length,
    });
    setLessonSaved(true);
  };

  // Active Precomputed Lesson View (ready for future precomputed lessons)
  if (activeLesson?.kind === 'precomputed') {
    const { lesson } = activeLesson;
    const step = lesson.steps[preStepIdx];
    const isLastStep = preStepIdx >= lesson.steps.length - 1;

    return (
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleExitLesson}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Lessons
          </button>

          <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
            {lesson.jlpt} · Offline Lesson
          </span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-lg font-bold text-slate-900">{lesson.title}</h1>
              {lesson.titleJp && (
                <p className="text-xs text-slate-500">{lesson.titleJp}</p>
              )}
            </div>
            <span className="text-xs font-semibold text-slate-500">
              Step {preStepIdx + 1}/{lesson.steps.length}
            </span>
          </div>

          {step && (
            <div className="mt-4 space-y-4">
              <h2 className="text-sm font-bold text-indigo-700">{step.title}</h2>
              <SimpleMarkdown text={step.markdown} />

              {step.examples && step.examples.length > 0 && (
                <div className="space-y-2">
                  {step.examples.map((ex, idx) => (
                    <div
                      key={`${step.id}-ex-${idx}`}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            {ex.jp}
                          </p>
                          <p className="text-xs text-slate-500">{ex.reading}</p>
                          <p className="mt-1 text-xs text-slate-700">{ex.en}</p>
                        </div>
                        {isAudioSupported && (
                          <AudioButton
                            size="sm"
                            variant="normal"
                            label="Listen"
                            isPlaying={playingId === `${step.id}-ex-${idx}`}
                            ariaLabel="Listen to example"
                            onClick={() =>
                              playingId === `${step.id}-ex-${idx}`
                                ? stopAudio()
                                : play(ex.jp, {
                                    rate: speechRate,
                                    id: `${step.id}-ex-${idx}`,
                                  })
                            }
                          />
                        )}
                      </div>
                      {ex.note && (
                        <p className="mt-1.5 text-xs text-amber-800">{ex.note}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {step.check && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
                    Practice Check
                  </p>
                  <p className="mt-1 text-sm font-medium text-slate-900">
                    {step.check.prompt}
                  </p>
                  {step.check.hint && (
                    <p className="mt-1 text-xs text-slate-600">
                      Hint: {step.check.hint}
                    </p>
                  )}

                  {/* Free-form answer input */}
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`check-input-${step.id}`}
                        className="text-xs font-medium text-slate-700"
                      >
                        Type your Japanese or romaji answer:
                      </label>
                      <button
                        type="button"
                        onClick={() => setRomajiMode((prev) => !prev)}
                        aria-pressed={romajiMode}
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${
                          romajiMode
                            ? 'border-indigo-300 bg-indigo-100 text-indigo-700'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        Romaji → かな
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <input
                        id={`check-input-${step.id}`}
                        type="text"
                        value={checkDraft}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setCheckDraft(
                            romajiMode ? toKana(raw, { IMEMode: true }) : raw,
                          );
                          setCheckResult(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && checkDraft.trim()) {
                            const res = checkJapaneseAnswer(
                              checkDraft,
                              step.check!,
                            );
                            setCheckResult(res);
                            if (
                              res.status === 'exact' ||
                              res.status === 'passable'
                            ) {
                              setRevealedCheck(true);
                            }
                          }
                        }}
                        placeholder="Type your Japanese or romaji answer..."
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                      <button
                        type="button"
                        disabled={!checkDraft.trim()}
                        onClick={() => {
                          const res = checkJapaneseAnswer(
                            checkDraft,
                            step.check!,
                          );
                          setCheckResult(res);
                          if (
                            res.status === 'exact' ||
                            res.status === 'passable'
                          ) {
                            setRevealedCheck(true);
                          }
                        }}
                        className="shrink-0 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                      >
                        Check Answer
                      </button>
                    </div>

                    {checkResult && (
                      <div
                        className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                          checkResult.status === 'exact' ||
                          checkResult.status === 'passable'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : checkResult.status === 'close'
                              ? 'border-amber-200 bg-amber-50 text-amber-900'
                              : 'border-rose-200 bg-rose-50 text-rose-900'
                        }`}
                      >
                        {checkResult.feedback}
                      </div>
                    )}
                  </div>

                  {/* Quick phrasing choices (multiple valid answers) */}
                  {step.check.quickChoices &&
                    step.check.quickChoices.length > 0 && (
                      <div className="mt-3 space-y-1.5 border-t border-indigo-200/70 pt-3">
                        <p className="text-xs font-medium text-slate-700">
                          Or choose a phrasing (multiple answers can work):
                        </p>
                        <div className="grid grid-cols-1 gap-1.5">
                          {step.check.quickChoices.map((choice, cIdx) => {
                            const isSelected = selectedQuickChoiceIdx === cIdx;
                            const qualityStyle =
                              isSelected && choice.quality === 'natural'
                                ? 'border-emerald-400 bg-emerald-50 text-emerald-950'
                                : isSelected && choice.quality === 'passable'
                                  ? 'border-teal-400 bg-teal-50 text-teal-950'
                                  : isSelected && choice.quality === 'mistake'
                                    ? 'border-rose-300 bg-rose-50 text-rose-950'
                                    : 'border-slate-200 bg-white text-slate-800 hover:border-indigo-300 hover:bg-indigo-50/40';
                            return (
                              <button
                                key={`${step.id}-qc-${cIdx}`}
                                type="button"
                                onClick={() => {
                                  setSelectedQuickChoiceIdx(cIdx);
                                  if (choice.quality !== 'mistake') {
                                    setRevealedCheck(true);
                                  }
                                }}
                                className={`rounded-lg border px-3 py-2 text-left text-xs transition ${qualityStyle}`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <span className="font-semibold">
                                    {choice.jp}
                                  </span>
                                  {isSelected && (
                                    <span
                                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                        choice.quality === 'natural'
                                          ? 'bg-emerald-200/80 text-emerald-900'
                                          : choice.quality === 'passable'
                                            ? 'bg-teal-200/80 text-teal-900'
                                            : 'bg-rose-200/80 text-rose-900'
                                      }`}
                                    >
                                      {choice.quality}
                                    </span>
                                  )}
                                </div>
                                {choice.reading && (
                                  <p className="mt-0.5 text-[11px] text-slate-500">
                                    {choice.reading}
                                  </p>
                                )}
                                {isSelected && choice.feedback && (
                                  <p className="mt-1 text-[11px] leading-relaxed text-slate-700">
                                    {choice.feedback}
                                  </p>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                  {!revealedCheck ? (
                    <button
                      type="button"
                      onClick={() => setRevealedCheck(true)}
                      className="mt-3 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                    >
                      Show All Acceptable Answers
                    </button>
                  ) : (
                    <div className="mt-3 space-y-1.5 border-t border-indigo-200 pt-2.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">
                            {step.check.sampleAnswerJp}
                          </p>
                          {step.check.sampleAnswerReading && (
                            <p className="text-slate-500">
                              {step.check.sampleAnswerReading}
                            </p>
                          )}
                          <p className="text-slate-700">
                            {step.check.sampleAnswerEn}
                          </p>
                        </div>
                        {isAudioSupported && (
                          <AudioButton
                            size="sm"
                            variant="normal"
                            label="Listen"
                            isPlaying={playingId === `${step.id}-sample-ans`}
                            ariaLabel="Listen to sample answer"
                            onClick={() =>
                              playingId === `${step.id}-sample-ans`
                                ? stopAudio()
                                : play(step.check!.sampleAnswerJp, {
                                    rate: speechRate,
                                    id: `${step.id}-sample-ans`,
                                  })
                            }
                          />
                        )}
                      </div>
                      {step.check.acceptableAnswers &&
                        step.check.acceptableAnswers.length > 0 && (
                          <div className="pt-1">
                            <p className="font-semibold text-slate-700">
                              Also acceptable:
                            </p>
                            <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-slate-600">
                              {step.check.acceptableAnswers.map((alt, aIdx) => (
                                <li key={`${step.id}-alt-${aIdx}`}>{alt}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      <p className="pt-1 text-slate-600">
                        {step.check.explanation}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              disabled={preStepIdx === 0}
              onClick={() => {
                setPreStepIdx((i) => Math.max(0, i - 1));
                setRevealedCheck(false);
                setCheckDraft('');
                setCheckResult(null);
                setSelectedQuickChoiceIdx(null);
              }}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Previous
            </button>

            {!isLastStep ? (
              <button
                type="button"
                onClick={() => {
                  setPreStepIdx((i) => Math.min(lesson.steps.length - 1, i + 1));
                  setRevealedCheck(false);
                  setCheckDraft('');
                  setCheckResult(null);
                  setSelectedQuickChoiceIdx(null);
                }}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Next Step
              </button>
            ) : (
              <button
                type="button"
                disabled={lessonSaved}
                onClick={() => void handleCompletePrecomputedLesson()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:bg-emerald-100 disabled:text-emerald-800"
              >
                <CheckCircle2 className="h-4 w-4" />
                {lessonSaved ? 'Lesson Completed' : 'Complete Lesson'}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Active Live AI Lesson View
  if (activeLesson?.kind === 'live') {
    const { blueprint, customFocus } = activeLesson;
    const visibleMessages = messages.filter((m) => !m.hidden);
    const liveText = stripThinking(streamingText);

    return (
      <div className="flex flex-col gap-3">
        {/* Top Bar */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleExitLesson}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Lessons
          </button>

          <div className="min-w-0 text-center">
            <h1 className="truncate text-sm font-bold text-slate-900">
              {blueprint.title}
            </h1>
            <p className="truncate text-xs text-slate-500">
              {blueprint.jlpt} · {blueprint.titleJp}
            </p>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={lessonSaved}
              onClick={() => void handleCompleteLiveLesson()}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                lessonSaved
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-emerald-600 text-white hover:bg-emerald-700'
              }`}
              title="Mark lesson completed"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {lessonSaved ? 'Saved' : 'Complete'}
            </button>
            <button
              type="button"
              onClick={() => startLiveLesson(blueprint, customFocus)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              title="Restart lesson"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Stage Pills */}
        <div className="grid grid-cols-4 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
          {LESSON_STAGES.map((item) => {
            const active = stage === item;
            return (
              <button
                key={item}
                type="button"
                onClick={() => setStage(item)}
                className={`rounded-lg px-2 py-1 text-xs font-semibold transition ${
                  active
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {item}
              </button>
            );
          })}
        </div>

        {/* Personalization Context Strip */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700">
            Level: {assessment.assessedLevel}
          </span>
          {assessment.strugglingWords.slice(0, 4).map((w) => (
            <span
              key={w.id}
              className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800"
            >
              {w.kanji} ({w.reading})
            </span>
          ))}
        </div>

        {/* Message Feed */}
        <div
          ref={scrollRef}
          className="flex h-[50vh] min-h-[300px] flex-col gap-3 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          {visibleMessages.length === 0 && !isStreaming && !error && (
            <p className="my-auto text-center text-sm text-slate-400">
              Starting your personalized lesson…
            </p>
          )}

          {visibleMessages.map((msg) =>
            msg.role === 'user' ? (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-indigo-600 px-3.5 py-2.5 text-sm text-white shadow-xs">
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                </div>
              </div>
            ) : (
              <div key={msg.id} className="flex justify-start">
                <div className="max-w-[94%] rounded-2xl rounded-bl-sm border border-slate-200 bg-slate-50/70 px-4 py-3 shadow-xs">
                  <SimpleMarkdown text={msg.content} />
                  {isAudioSupported && extractJapaneseForSpeech(msg.content) && (
                    <div className="mt-2.5 flex items-center gap-1.5 border-t border-slate-200/70 pt-2">
                      <AudioButton
                        size="sm"
                        variant="normal"
                        label="Listen"
                        isPlaying={playingId === msg.id}
                        ariaLabel="Listen to Japanese examples"
                        onClick={() =>
                          playingId === msg.id
                            ? stopAudio()
                            : play(extractJapaneseForSpeech(msg.content), {
                                rate: speechRate,
                                id: msg.id,
                              })
                        }
                      />
                      <AudioButton
                        size="sm"
                        variant="slow"
                        label="Slow"
                        isPlaying={playingId === `${msg.id}-slow`}
                        ariaLabel="Listen slowly to Japanese examples"
                        onClick={() =>
                          playingId === `${msg.id}-slow`
                            ? stopAudio()
                            : play(extractJapaneseForSpeech(msg.content), {
                                rate: slowRate,
                                id: `${msg.id}-slow`,
                              })
                        }
                      />
                    </div>
                  )}
                </div>
              </div>
            ),
          )}

          {isStreaming && (
            <div className="flex justify-start">
              <div className="max-w-[94%] rounded-2xl rounded-bl-sm border border-indigo-200 bg-indigo-50/40 px-4 py-3">
                {liveText ? (
                  <SimpleMarkdown text={liveText} />
                ) : (
                  <p className="text-sm text-slate-500">Thinking…</p>
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="flex flex-col gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
              <div>
                <button
                  type="button"
                  onClick={handleRetry}
                  className="rounded-lg bg-rose-600 px-3 py-1 font-semibold text-white hover:bg-rose-700"
                >
                  Retry
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Quick Actions */}
        <div className="flex flex-wrap gap-1.5">
          {LESSON_QUICK_ACTIONS.map((action) => (
            <button
              key={action.id}
              type="button"
              disabled={isStreaming}
              onClick={() => handleQuickAction(action)}
              className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 disabled:opacity-50"
            >
              {action.label}
            </button>
          ))}
        </div>

        {/* Composer */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2.5 shadow-sm">
          <div className="mb-1.5 flex items-center justify-between px-1">
            <button
              type="button"
              onClick={() => setRomajiMode((v) => !v)}
              aria-pressed={romajiMode}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                romajiMode
                  ? 'bg-indigo-100 text-indigo-700'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Romaji → Kana: {romajiMode ? 'ON' : 'OFF'}
            </button>
            <span className="text-[11px] text-slate-400">
              {activeModel}
            </span>
          </div>
          <div className="flex items-end gap-2">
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
              placeholder="Answer the prompt, ask a question, or try a sentence…"
              className="min-h-[44px] flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:outline-none"
            />
            {isStreaming ? (
              <button
                type="button"
                onClick={stop}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white hover:bg-rose-700"
                title="Stop generating"
              >
                <Square className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!draft.trim()}
                onClick={() => sendLessonReply(draft)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400"
                title="Send"
              >
                <Send className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Overview / Catalog View
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
            Adaptive Tutor
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">
            Guided Lessons
          </h1>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${
            canUseLiveAI
              ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
              : 'bg-slate-100 text-slate-600 ring-slate-200'
          }`}
        >
          <Bot className="h-3.5 w-3.5" />
          {canUseLiveAI ? activeModel : 'AI Offline'}
        </span>
      </header>

      {/* Level Assessment Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <GraduationCap className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-indigo-600 px-2.5 py-0.5 text-xs font-bold text-white">
                  {assessment.assessedLevel}
                </span>
                <h2 className="text-sm font-bold text-slate-900">
                  {assessment.readinessLabel}
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Assessed from your saved SRS words &amp; completed conversations
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAssessmentDetails((v) => !v)}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            aria-label="Toggle assessment details"
          >
            {showAssessmentDetails ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
        </div>

        <div className="mt-3 grid grid-cols-4 gap-2">
          <div className="rounded-xl bg-slate-50 p-2 text-center">
            <p className="text-base font-bold text-slate-900">
              {assessment.masteredWordsCount}
            </p>
            <p className="text-[11px] text-slate-500">Mastered</p>
          </div>
          <div className="rounded-xl bg-amber-50/70 p-2 text-center">
            <p className="text-base font-bold text-amber-800">
              {assessment.strugglingWordsCount}
            </p>
            <p className="text-[11px] text-amber-700">Weak Words</p>
          </div>
          <div className="rounded-xl bg-slate-50 p-2 text-center">
            <p className="text-base font-bold text-slate-900">
              {assessment.completedConversationsCount}
            </p>
            <p className="text-[11px] text-slate-500">Convos</p>
          </div>
          <div className="rounded-xl bg-emerald-50/70 p-2 text-center">
            <p className="text-base font-bold text-emerald-800">
              {assessment.completedLessonsCount}
            </p>
            <p className="text-[11px] text-emerald-700">Lessons</p>
          </div>
        </div>

        {showAssessmentDetails && (
          <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
            <ul className="list-disc space-y-1 pl-4">
              {assessment.assessmentReasons.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
            {assessment.strugglingWords.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 pt-1">
                <span className="font-semibold text-slate-700">
                  Target weak words:
                </span>
                {assessment.strugglingWords.slice(0, 6).map((w) => (
                  <span
                    key={w.id}
                    className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800"
                  >
                    {w.kanji} ({w.meaning})
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Custom Topic Launcher */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-indigo-600" />
          <h2 className="text-sm font-bold text-slate-900">
            Custom In-Depth Lesson
          </h2>
        </div>
        <p className="mt-0.5 text-xs text-slate-500">
          Ask for a step-by-step lesson on any grammar point or situation tailored to your {assessment.assessedLevel} profile.
        </p>
        <div className="mt-3 flex gap-2">
          <input
            type="text"
            value={customTopic}
            onChange={(e) => setCustomTopic(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleStartCustomLesson();
            }}
            placeholder="e.g. は vs が, polite hotel requests, 〜てみる…"
            className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:outline-none"
          />
          <button
            type="button"
            disabled={!canUseLiveAI || !customTopic.trim()}
            onClick={handleStartCustomLesson}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400"
          >
            Start
          </button>
        </div>
      </section>

      {!canUseLiveAI && precomputedLessons.length === 0 && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">Local AI (Ollama) is not connected</p>
            <p className="mt-0.5 text-amber-800">
              In-depth guided lessons run live via Ollama (check Settings). If offline precomputed lessons are added later, they will appear here automatically.
            </p>
          </div>
        </div>
      )}

      {/* Filter Pills */}
      <div className="flex items-center gap-1.5">
        {(
          [
            { id: 'recommended', label: 'Recommended' },
            { id: 'N5', label: 'N5' },
            { id: 'N4', label: 'N4' },
            { id: 'N3', label: 'N3' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              filter === tab.id
                ? 'bg-indigo-600 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Lesson Cards */}
      <section className="flex flex-col gap-3">
        {filteredLessons.map((rec: RecommendedLesson) => {
          const { blueprint, reasons, matchedWeakWords, isCompleted, precomputed } =
            rec;
          return (
            <article
              key={blueprint.id}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-bold text-indigo-700">
                    {blueprint.jlpt}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                    <Clock className="h-3 w-3" />
                    {blueprint.estimatedMinutes} min
                  </span>
                  {isCompleted && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3 w-3" />
                      Completed
                    </span>
                  )}
                  {precomputed && (
                    <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700">
                      Offline Ready
                    </span>
                  )}
                </div>
                <span className="text-xs text-slate-400">{blueprint.titleJp}</span>
              </div>

              <h3 className="mt-2 text-sm font-bold text-slate-900">
                {blueprint.title}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {blueprint.summary}
              </p>

              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {blueprint.grammarFocus.map((item) => (
                  <span
                    key={item}
                    className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                  >
                    {item}
                  </span>
                ))}
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <div className="text-[11px] text-slate-500">
                  {reasons.slice(0, 2).join(' · ')}
                  {matchedWeakWords.length > 0 && (
                    <span className="ml-1 text-amber-700">
                      ({matchedWeakWords.map((w) => w.kanji).slice(0, 3).join(', ')})
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {precomputed && (
                    <button
                      type="button"
                      onClick={() => startPrecomputedLesson(precomputed)}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      Offline
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!canUseLiveAI}
                    onClick={() => startLiveLesson(blueprint)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400"
                  >
                    <GraduationCap className="h-3.5 w-3.5" />
                    Start Live Lesson
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}
