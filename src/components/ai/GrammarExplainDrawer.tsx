import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, RotateCcw, Send, Square, X } from 'lucide-react';
import { useAudio } from '../../hooks/useAudio';
import { useOllamaStream } from '../../hooks/useOllamaStream';
import { stripThinking, type ChatMessage } from '../../services/ollama';
import {
  buildGrammarExplainPrompt,
  GRAMMAR_SYSTEM_PROMPT,
} from '../../services/tutorPrompts';
import type { VocabItem } from '../../types/curriculum';
import type { PrecomputedGrammarEntry } from '../../types/precomputed';
import { AudioButton } from '../AudioButton';
import { SimpleMarkdown } from './SimpleMarkdown';

export interface GrammarExplainDrawerProps {
  item: VocabItem;
  hasLocalAI: boolean;
  ollamaUrl: string;
  activeModel: string;
  precomputed?: PrecomputedGrammarEntry | null;
  speechRate?: number;
  onClose: () => void;
}

export function GrammarExplainDrawer({
  item,
  hasLocalAI,
  ollamaUrl,
  activeModel,
  precomputed = null,
  speechRate = 1.0,
  onClose,
}: GrammarExplainDrawerProps) {
  const canUseLiveAI = hasLocalAI && Boolean(activeModel);
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [followUp, setFollowUp] = useState('');
  const [isShowingPrecomputed, setIsShowingPrecomputed] = useState(
    Boolean(precomputed),
  );

  const { streamingText, isStreaming, error, start, stop, clearError } =
    useOllamaStream(ollamaUrl, activeModel);
  const {
    play,
    stop: stopAudio,
    playingId,
    isSupported: isAudioSupported,
  } = useAudio();

  const lastRequestRef = useRef<ChatMessage[] | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const runExplanation = useCallback(
    async (messagesToSend: ChatMessage[]) => {
      lastRequestRef.current = messagesToSend;
      const result = await start([
        { role: 'system', content: GRAMMAR_SYSTEM_PROMPT },
        ...messagesToSend,
      ]);

      if (result !== null) {
        const cleaned = stripThinking(result.text);
        if (cleaned) {
          setHistory([...messagesToSend, { role: 'assistant', content: cleaned }]);
        }
      }
    },
    [start],
  );

  useEffect(() => {
    const promptMsg: ChatMessage = {
      role: 'user',
      content: buildGrammarExplainPrompt(item),
    };

    if (precomputed?.markdown) {
      setIsShowingPrecomputed(true);
      setHistory([
        promptMsg,
        { role: 'assistant', content: precomputed.markdown },
      ]);
      return () => {
        stop();
      };
    }

    setIsShowingPrecomputed(false);
    if (!canUseLiveAI) {
      setHistory([promptMsg]);
      return;
    }

    const initial: ChatMessage[] = [promptMsg];
    setHistory(initial);
    void runExplanation(initial);

    return () => {
      stop();
    };
  }, [item, precomputed, canUseLiveAI, runExplanation, stop]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const el = bodyRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [history, streamingText, error]);

  const handleFollowUpSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = followUp.trim();
    if (!trimmed || isStreaming || !canUseLiveAI) {
      return;
    }

    clearError();
    const nextHistory: ChatMessage[] = [
      ...history,
      { role: 'user', content: trimmed },
    ];
    setHistory(nextHistory);
    setFollowUp('');
    void runExplanation(nextHistory);
  };

  const handleRegenerate = () => {
    if (isStreaming || !canUseLiveAI || history.length === 0) {
      return;
    }
    clearError();
    setIsShowingPrecomputed(false);
    const baseHistory =
      history[history.length - 1]?.role === 'assistant'
        ? history.slice(0, -1)
        : history;
    setHistory(baseHistory);
    void runExplanation(baseHistory);
  };

  const handleRetry = () => {
    if (isStreaming || !canUseLiveAI || !lastRequestRef.current) {
      return;
    }
    clearError();
    void runExplanation(lastRequestRef.current);
  };

  const visibleMessages = history.slice(1);
  const liveText = stripThinking(streamingText);
  const headerBadge = isShowingPrecomputed && precomputed
    ? precomputed.source === 'seed'
      ? 'Starter Guide'
      : `Offline · ${precomputed.model}`
    : activeModel || 'Local AI';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Grammar Tutor for ${item.kanji}`}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-md flex-col rounded-t-2xl bg-white shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900">
              Grammar Tutor ({headerBadge})
            </h3>
            <p className="text-xs text-slate-500">
              {item.kanji} ({item.reading}) — {item.meaning}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {isAudioSupported && (
              <AudioButton
                variant="icon"
                size="sm"
                isPlaying={playingId === 'drawer-word'}
                ariaLabel={`Listen to ${item.kanji}`}
                onClick={() =>
                  playingId === 'drawer-word'
                    ? stopAudio()
                    : play(item.kanji, {
                        audioFile: item.audioFile,
                        rate: speechRate,
                        id: 'drawer-word',
                      })
                }
              />
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Close grammar drawer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div ref={bodyRef} className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {!canUseLiveAI && visibleMessages.length === 0 ? (
            <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
              No precomputed offline guide for this word yet and Ollama is not connected.
            </p>
          ) : (
            <>
              {visibleMessages.map((msg, idx) =>
                msg.role === 'user' ? (
                  <div key={`u-${idx}`} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-indigo-600 px-3.5 py-2 text-sm text-white">
                      {msg.content}
                    </div>
                  </div>
                ) : (
                  <div key={`a-${idx}`} className="rounded-xl bg-slate-50 p-3.5">
                    <SimpleMarkdown text={stripThinking(msg.content)} />
                  </div>
                ),
              )}

              {isStreaming && (
                <div className="rounded-xl bg-slate-50 p-3.5">
                  {liveText ? (
                    <SimpleMarkdown text={liveText} />
                  ) : (
                    <p className="animate-pulse text-sm text-slate-400">
                      Thinking…
                    </p>
                  )}
                </div>
              )}

              {error && (
                <div className="flex flex-col gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    <span>{error}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="self-start rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    Retry
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {canUseLiveAI ? (
          <form
            onSubmit={handleFollowUpSubmit}
            className="flex items-center gap-2 border-t border-slate-100 px-4 py-3"
          >
            <button
              type="button"
              onClick={handleRegenerate}
              disabled={isStreaming || history.length === 0}
              title="Regenerate explanation"
              aria-label="Regenerate explanation"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
            <input
              type="text"
              value={followUp}
              onChange={(e) => setFollowUp(e.target.value)}
              disabled={isStreaming}
              placeholder="Ask a follow-up question…"
              className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:bg-slate-50"
            />
            {isStreaming ? (
              <button
                type="button"
                onClick={stop}
                aria-label="Stop streaming"
                className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!followUp.trim()}
                aria-label="Send follow-up"
                className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </button>
            )}
          </form>
        ) : (
          <div className="border-t border-slate-100 px-5 py-3 text-center text-xs text-slate-500">
            Offline precomputed explanation — connect Ollama on PC to regenerate or ask follow-up questions.
          </div>
        )}
      </div>
    </div>
  );
}
