import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BedDouble,
  Bot,
  CheckCircle2,
  Lightbulb,
  MapPin,
  RotateCcw,
  Send,
  Shirt,
  Square,
  Store,
  TrainFront,
  UtensilsCrossed,
  Volume2,
} from 'lucide-react';
import { toKana } from 'wanakana';
import { AudioButton } from '../components/AudioButton';
import {
  db,
  DEFAULT_SETTINGS,
  recordCompletedConversation,
  useDexieLiveQuery,
} from '../db/database';
import { getRecentlyStudiedItems } from '../engine/sessionManager';
import { useAudio } from '../hooks/useAudio';
import { useOllamaStream } from '../hooks/useOllamaStream';
import { stripThinking, type ChatMessage } from '../services/ollama';
import {
  buildRoleplaySystemPrompt,
  parseTutorReply,
  ROLEPLAY_KICKOFF,
  ROLEPLAY_SCENARIOS,
  truncateToSingleRoleplayTurn,
  type RoleplayScenario,
} from '../services/tutorPrompts';
import { BranchingConversation } from '../components/conversation/BranchingConversation';
import { SampleDialogueViewer } from '../components/conversation/SampleDialogueViewer';
import { loadBranchingTrees, loadSampleDialogues } from '../services/precomputedData';
import type { BranchingTree, SampleDialogue } from '../types/precomputed';
import type { VocabItem } from '../types/curriculum';

export interface ConversationProps {
  hasLocalAI: boolean;
  ollamaUrl: string;
  activeModel: string;
}

type ConversationMode = 'live' | 'branching' | 'guided' | 'samples';

interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  hidden?: boolean;
}

const SCENARIO_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  'train-ticket': TrainFront,
  restaurant: UtensilsCrossed,
  hotel: BedDouble,
  konbini: Store,
  directions: MapPin,
  shopping: Shirt,
};

function makeId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

interface TutorBubbleAudioProps {
  isSupported: boolean;
  playingId: string | null;
  messageId: string;
  onPlay: (jpText: string, slow: boolean) => void;
  onStop: () => void;
}

function TutorBubbleContent({
  rawText,
  showEnglish,
  hideTip = false,
  audio,
}: {
  rawText: string;
  showEnglish: boolean;
  hideTip?: boolean;
  audio?: TutorBubbleAudioProps;
}) {
  const parsed = parseTutorReply(stripThinking(rawText));

  return (
    <div className="space-y-2">
      {parsed.jp && (
        <p className="whitespace-pre-wrap text-base font-medium leading-relaxed text-slate-900">
          {parsed.jp}
        </p>
      )}
      {showEnglish && parsed.en && (
        <p className="whitespace-pre-wrap text-sm text-slate-500">{parsed.en}</p>
      )}
      {!hideTip && parsed.tip && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span className="whitespace-pre-wrap">{parsed.tip}</span>
        </div>
      )}
      {audio?.isSupported && parsed.jp && (
        <div className="flex items-center gap-1.5 pt-0.5">
          <AudioButton
            size="sm"
            variant="normal"
            label="Listen"
            isPlaying={audio.playingId === audio.messageId}
            ariaLabel="Listen to tutor reply"
            onClick={() =>
              audio.playingId === audio.messageId
                ? audio.onStop()
                : audio.onPlay(parsed.jp, false)
            }
          />
          <AudioButton
            size="sm"
            variant="slow"
            label="Slow"
            isPlaying={audio.playingId === `${audio.messageId}-slow`}
            ariaLabel="Listen slowly to tutor reply"
            onClick={() =>
              audio.playingId === `${audio.messageId}-slow`
                ? audio.onStop()
                : audio.onPlay(parsed.jp, true)
            }
          />
        </div>
      )}
    </div>
  );
}

export function Conversation({
  hasLocalAI,
  ollamaUrl,
  activeModel,
}: ConversationProps) {
  const canUseLiveAI = hasLocalAI && Boolean(activeModel);
  const [mode, setMode] = useState<ConversationMode>(() =>
    canUseLiveAI ? 'live' : 'branching',
  );
  const userPickedModeRef = useRef(false);

  const [trees, setTrees] = useState<BranchingTree[]>([]);
  const [dialogues, setDialogues] = useState<SampleDialogue[]>([]);
  const [isLoadingPrecomputed, setIsLoadingPrecomputed] = useState(true);

  const [vocab, setVocab] = useState<VocabItem[]>([]);
  const [scenario, setScenario] = useState<RoleplayScenario | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [showEnglish, setShowEnglish] = useState(true);
  const [romajiMode, setRomajiMode] = useState(false);
  const [draft, setDraft] = useState('');
  const [liveSaved, setLiveSaved] = useState(false);
  const savedLiveRunRef = useRef(false);

  const { streamingText, isStreaming, error, start, stop, clearError } =
    useOllamaStream(ollamaUrl, activeModel);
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

  const lastRequestRef = useRef<{
    scenario: RoleplayScenario;
    messages: UiMessage[];
  } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!userPickedModeRef.current && canUseLiveAI) {
      setMode('live');
    }
  }, [canUseLiveAI]);

  useEffect(() => {
    let active = true;
    Promise.all([loadBranchingTrees(), loadSampleDialogues()])
      .then(([loadedTrees, loadedDialogues]) => {
        if (!active) return;
        setTrees(loadedTrees);
        setDialogues(loadedDialogues);
        setIsLoadingPrecomputed(false);
      })
      .catch(() => {
        if (active) {
          setIsLoadingPrecomputed(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    getRecentlyStudiedItems(12)
      .then((items) => {
        if (active) {
          setVocab(items);
        }
      })
      .catch(() => {
        // Leave vocab empty if deck loading fails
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

  const runTurn = useCallback(
    async (activeScenario: RoleplayScenario, conversation: UiMessage[]) => {
      lastRequestRef.current = {
        scenario: activeScenario,
        messages: conversation,
      };

      const apiMessages: ChatMessage[] = [
        {
          role: 'system',
          content: buildRoleplaySystemPrompt(activeScenario, vocab),
        },
        ...conversation.map(({ role, content }) => ({ role, content })),
      ];

      const result = await start(apiMessages, {
        options: { temperature: 0.7 },
        shouldStop: (acc) =>
          truncateToSingleRoleplayTurn(stripThinking(acc), { streaming: true })
            .truncated,
      });
      if (result !== null) {
        const cleaned = truncateToSingleRoleplayTurn(
          stripThinking(result.text),
        ).text;
        if (cleaned) {
          setMessages([
            ...conversation,
            { id: makeId(), role: 'assistant', content: cleaned },
          ]);
        }
      }
    },
    [start, vocab],
  );

  const maybeRecordLiveConversation = useCallback(
    (activeScenario: RoleplayScenario | null, conversation: UiMessage[]) => {
      if (!activeScenario || savedLiveRunRef.current) {
        return;
      }
      const learnerTurns = conversation.filter(
        (m) => m.role === 'user' && !m.hidden,
      ).length;
      if (learnerTurns < 2) {
        return;
      }
      savedLiveRunRef.current = true;
      setLiveSaved(true);
      void recordCompletedConversation({
        scenarioId: activeScenario.id,
        mode: 'live',
        title: activeScenario.title,
        turnsCount: learnerTurns,
      });
    },
    [],
  );

  const startScenario = (selected: RoleplayScenario) => {
    maybeRecordLiveConversation(scenario, messages);
    stop();
    stopAudio();
    clearError();
    savedLiveRunRef.current = false;
    setLiveSaved(false);
    setScenario(selected);
    setDraft('');

    const initial: UiMessage[] = [
      {
        id: makeId(),
        role: 'user',
        content: ROLEPLAY_KICKOFF,
        hidden: true,
      },
    ];
    setMessages(initial);
    void runTurn(selected, initial);
  };

  const handleBackToScenarios = () => {
    maybeRecordLiveConversation(scenario, messages);
    stop();
    stopAudio();
    clearError();
    savedLiveRunRef.current = false;
    setLiveSaved(false);
    setScenario(null);
    setMessages([]);
    setDraft('');
  };

  const handleSend = () => {
    if (!scenario || isStreaming) {
      return;
    }
    const trimmed = draft.trim();
    if (!trimmed) {
      return;
    }

    stopAudio();
    clearError();
    const nextMessages: UiMessage[] = [
      ...messages,
      { id: makeId(), role: 'user', content: trimmed },
    ];
    setMessages(nextMessages);
    setDraft('');
    void runTurn(scenario, nextMessages);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      handleSend();
    }
  };

  const handleRetry = () => {
    if (isStreaming || !lastRequestRef.current) {
      return;
    }
    clearError();
    const { scenario: savedScenario, messages: savedMessages } =
      lastRequestRef.current;
    void runTurn(savedScenario, savedMessages);
  };

  const handleModeChange = (nextMode: ConversationMode) => {
    maybeRecordLiveConversation(scenario, messages);
    userPickedModeRef.current = true;
    stop();
    stopAudio();
    clearError();
    setMode(nextMode);
  };

  const renderModeSwitcher = () => (
    <div
      role="tablist"
      aria-label="Conversation mode"
      className="grid grid-cols-4 gap-1 rounded-2xl border border-slate-200 bg-slate-100 p-1"
    >
      {(
        [
          { id: 'live', label: 'Live AI' },
          { id: 'branching', label: 'Branching' },
          { id: 'guided', label: 'Guided' },
          { id: 'samples', label: 'Samples' },
        ] as const
      ).map((tab) => {
        const isActive = mode === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => handleModeChange(tab.id)}
            className={`rounded-xl px-2 py-2 text-xs font-semibold transition ${
              isActive
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );

  if (mode === 'branching' || mode === 'guided') {
    return (
      <div className="flex flex-col gap-4">
        <header className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
              Offline Precomputed Mode
            </p>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">
              Conversation Tutor
            </h1>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200">
            {mode === 'branching' ? 'Branching Choices' : 'Guided Typing'}
          </span>
        </header>

        {renderModeSwitcher()}

        <BranchingConversation
          mode={mode}
          trees={trees}
          isLoading={isLoadingPrecomputed}
          speechRate={speechRate}
        />
      </div>
    );
  }

  if (mode === 'samples') {
    return (
      <div className="flex flex-col gap-4">
        <header className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
              Offline Precomputed Mode
            </p>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">
              Conversation Tutor
            </h1>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200">
            Listen &amp; Shadow
          </span>
        </header>

        {renderModeSwitcher()}

        <SampleDialogueViewer
          dialogues={dialogues}
          isLoading={isLoadingPrecomputed}
          speechRate={speechRate}
        />
      </div>
    );
  }

  if (!canUseLiveAI) {
    return (
      <div className="flex flex-col gap-4">
        <header>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Live AI Mode
          </p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">
            Conversation Tutor
          </h1>
        </header>

        {renderModeSwitcher()}

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
              <Bot className="h-6 w-6" />
            </div>
            <div className="text-sm text-slate-600">
              <p className="font-semibold text-slate-900">
                Ollama not connected on this device
              </p>
              <p className="mt-1 leading-relaxed">
                Free-form live roleplay uses a local Ollama server (for example{' '}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-800">
                  ollama pull gemma4:26b
                </code>
                ). Without Ollama, you can practice right now using the offline{' '}
                <strong>Branching</strong>, <strong>Guided</strong>, or{' '}
                <strong>Samples</strong> tabs above.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleModeChange('branching')}
                  className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  Open Branching Roleplay
                </button>
                <button
                  type="button"
                  onClick={() => handleModeChange('guided')}
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Open Guided Typing
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    );
  }

  if (!scenario) {
    return (
      <div className="flex flex-col gap-4">
        <header className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-600">
              PC Local AI Mode
            </p>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">
              Conversation Tutor
            </h1>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
            <Bot className="h-3.5 w-3.5" />
            {activeModel}
          </span>
        </header>

        {renderModeSwitcher()}

        {vocab.length > 0 && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Words from your recent study
            </h2>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {vocab.map((item) => {
                const chipId = `vocab-${item.id}`;
                const isChipPlaying = playingId === chipId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!isAudioSupported}
                    onClick={() =>
                      isChipPlaying
                        ? stopAudio()
                        : play(item.kanji, {
                            audioFile: item.audioFile,
                            rate: speechRate,
                            id: chipId,
                          })
                    }
                    title={`${item.reading} — ${item.meaning}`}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                      isChipPlaying
                        ? 'border-indigo-400 bg-indigo-100 text-indigo-900'
                        : 'border-indigo-100 bg-indigo-50 text-indigo-800 hover:border-indigo-300 hover:bg-indigo-100/70'
                    } disabled:cursor-default`}
                  >
                    <span>{item.kanji}</span>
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

        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {ROLEPLAY_SCENARIOS.map((item) => {
            const Icon = SCENARIO_ICONS[item.id] ?? Bot;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => startScenario(item)}
                className="flex flex-col items-start gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-indigo-300 hover:bg-indigo-50/40 active:scale-[0.99]"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                    <Icon className="h-5 w-5" />
                  </div>
                  <span className="text-xs font-medium text-slate-400">
                    {item.titleJp}
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {item.title}
                  </h3>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                    {item.description}
                  </p>
                </div>
              </button>
            );
          })}
        </section>
      </div>
    );
  }

  const visibleMessages = messages.filter((m) => !m.hidden);
  const learnerTurnCount = visibleMessages.filter((m) => m.role === 'user').length;
  const liveText = truncateToSingleRoleplayTurn(stripThinking(streamingText), {
    streaming: true,
  }).text;

  return (
    <div className="flex flex-col gap-3">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleBackToScenarios}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Scenarios
        </button>

        <div className="min-w-0 text-center">
          <h1 className="truncate text-sm font-bold text-slate-900">
            {scenario.title}
          </h1>
          <p className="truncate text-xs text-slate-500">{scenario.titleJp}</p>
        </div>

        <div className="flex items-center gap-1">
          {learnerTurnCount >= 2 && (
            <button
              type="button"
              disabled={liveSaved}
              onClick={() => maybeRecordLiveConversation(scenario, messages)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                liveSaved
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'text-indigo-600 hover:bg-indigo-50'
              }`}
              title="Log this conversation for level assessment"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {liveSaved ? 'Saved' : 'Save'}
            </button>
          )}
          <button
            type="button"
            onClick={() => startScenario(scenario)}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
            title="Restart scenario"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restart
          </button>
        </div>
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
      </div>

      {/* Message List */}
      <div
        ref={scrollRef}
        className="flex max-h-[58vh] min-h-[40vh] flex-col gap-3 overflow-y-auto rounded-2xl border border-slate-200 bg-slate-100/70 p-4"
      >
        {visibleMessages.map((msg, idx) => {
          if (msg.role === 'user') {
            return (
              <div key={msg.id} className="flex flex-col items-end gap-1">
                <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-indigo-600 px-4 py-2.5 text-sm text-white shadow-sm">
                  {msg.content}
                </div>
                {isAudioSupported && msg.content.trim() && (
                  <div className="flex items-center gap-1.5">
                    <AudioButton
                      size="sm"
                      variant="normal"
                      label="Listen"
                      isPlaying={playingId === msg.id}
                      ariaLabel="Listen to your message"
                      onClick={() =>
                        playingId === msg.id
                          ? stopAudio()
                          : play(msg.content, { rate: speechRate, id: msg.id })
                      }
                    />
                    <AudioButton
                      size="sm"
                      variant="slow"
                      label="Slow"
                      isPlaying={playingId === `${msg.id}-slow`}
                      ariaLabel="Listen slowly to your message"
                      onClick={() =>
                        playingId === `${msg.id}-slow`
                          ? stopAudio()
                          : play(msg.content, {
                              rate: slowRate,
                              id: `${msg.id}-slow`,
                            })
                      }
                    />
                  </div>
                )}
              </div>
            );
          }

          const hasPriorLearnerTurn = visibleMessages
            .slice(0, idx)
            .some((m) => m.role === 'user');

          return (
            <div key={msg.id} className="flex justify-start">
              <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-4 py-3 shadow-sm">
                <TutorBubbleContent
                  rawText={msg.content}
                  showEnglish={showEnglish}
                  hideTip={!hasPriorLearnerTurn}
                  audio={{
                    isSupported: isAudioSupported,
                    playingId,
                    messageId: msg.id,
                    onPlay: (jpText, slow) =>
                      play(jpText, {
                        rate: slow ? slowRate : speechRate,
                        id: slow ? `${msg.id}-slow` : msg.id,
                      }),
                    onStop: stopAudio,
                  }}
                />
              </div>
            </div>
          );
        })}

        {isStreaming && (
          <div className="flex justify-start">
            <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-4 py-3 shadow-sm">
              {liveText ? (
                <TutorBubbleContent
                  rawText={liveText}
                  showEnglish={showEnglish}
                  hideTip={learnerTurnCount === 0}
                />
              ) : (
                <div className="flex items-center gap-1.5 py-1" aria-label="Typing">
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.3s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.15s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={handleRetry}
            className="shrink-0 rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-700"
          >
            Retry
          </button>
        </div>
      )}

      {/* Input Bar */}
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
          disabled={isStreaming}
          placeholder="Reply in Japanese, romaji, or English if you get stuck…"
          className="min-w-0 w-full resize-none rounded-xl bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:opacity-60"
        />
        <div className="flex items-center justify-between gap-2">
          {isAudioSupported ? (
            <div className="flex items-center gap-1.5">
              <AudioButton
                size="sm"
                variant="normal"
                label="Listen"
                disabled={!draft.trim()}
                isPlaying={playingId === 'live-draft'}
                ariaLabel="Listen to your draft message"
                onClick={() =>
                  playingId === 'live-draft'
                    ? stopAudio()
                    : play(draft.trim(), {
                        rate: speechRate,
                        id: 'live-draft',
                      })
                }
              />
              <AudioButton
                size="sm"
                variant="slow"
                label="Slow"
                disabled={!draft.trim()}
                isPlaying={playingId === 'live-draft-slow'}
                ariaLabel="Listen slowly to your draft message"
                onClick={() =>
                  playingId === 'live-draft-slow'
                    ? stopAudio()
                    : play(draft.trim(), {
                        rate: slowRate,
                        id: 'live-draft-slow',
                      })
                }
              />
            </div>
          ) : (
            <span />
          )}
          {isStreaming ? (
            <button
              type="button"
              onClick={stop}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSend}
              disabled={!draft.trim()}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              Send
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
