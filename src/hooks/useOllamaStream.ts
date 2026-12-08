import { useCallback, useEffect, useRef, useState } from 'react';
import {
  describeOllamaError,
  streamOllamaChat,
  type ChatMessage,
} from '../services/ollama';

export interface StreamResult {
  text: string;
  aborted: boolean;
}

export interface OllamaStreamState {
  streamingText: string;
  isStreaming: boolean;
  error: string | null;
  start: (messages: ChatMessage[]) => Promise<StreamResult | null>;
  stop: () => void;
  clearError: () => void;
}

export function useOllamaStream(
  ollamaUrl: string,
  model: string,
): OllamaStreamState {
  const [streamingText, setStreamingText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);

  const stop = useCallback(() => {
    controllerRef.current?.abort();
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      controllerRef.current?.abort();
    };
  }, []);

  const start = useCallback(
    async (messages: ChatMessage[]): Promise<StreamResult | null> => {
      controllerRef.current?.abort();

      const controller = new AbortController();
      controllerRef.current = controller;
      const runId = ++runIdRef.current;
      const isCurrent = () => runIdRef.current === runId;

      setStreamingText('');
      setError(null);
      setIsStreaming(true);

      let acc = '';
      try {
        for await (const delta of streamOllamaChat(
          ollamaUrl,
          model,
          messages,
          controller.signal,
        )) {
          if (!isCurrent()) {
            return null;
          }
          acc += delta;
          setStreamingText(acc);
        }

        if (!isCurrent()) {
          return null;
        }
        return { text: acc, aborted: false };
      } catch (err) {
        if (!isCurrent()) {
          return null;
        }

        const isAbort =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError');
        if (isAbort) {
          return { text: acc, aborted: true };
        }

        setError(describeOllamaError(err, ollamaUrl));
        return null;
      } finally {
        if (isCurrent()) {
          setIsStreaming(false);
          if (controllerRef.current === controller) {
            controllerRef.current = null;
          }
        }
      }
    },
    [ollamaUrl, model],
  );

  return {
    streamingText,
    isStreaming,
    error,
    start,
    stop,
    clearError,
  };
}
