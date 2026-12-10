import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveBundledAssetUrl } from '../engine/sessionManager';

export interface PlayOptions {
  audioFile?: string;
  rate?: number;
  id?: string;
}

export interface UseAudioResult {
  play: (text: string, audioFileOrOptions?: string | PlayOptions) => void;
  stop: () => void;
  isPlaying: boolean;
  playingId: string | null;
  isSupported: boolean;
  hasJapaneseVoice: boolean;
}

const JAPANESE_LANG_RE = /^ja([-_]|$)/i;
const PREFERRED_VOICE_RE =
  /natural|google|kyoko|o-ren|nanami|keita|haruka|ayumi|hattori|siri/i;

export function pickJapaneseVoice<
  T extends Pick<SpeechSynthesisVoice, 'lang' | 'name' | 'localService'>,
>(voices: readonly T[]): T | null {
  let bestVoice: T | null = null;
  let bestScore = -1;

  for (const voice of voices) {
    if (!JAPANESE_LANG_RE.test(voice.lang)) {
      continue;
    }

    let score = 0;
    if (voice.lang.replace('_', '-').toLowerCase() === 'ja-jp') {
      score += 4;
    }
    if (PREFERRED_VOICE_RE.test(voice.name)) {
      score += 2;
    }
    if (voice.localService) {
      score += 1;
    }

    if (score > bestScore) {
      bestScore = score;
      bestVoice = voice;
    }
  }

  return bestVoice;
}

// Cache missing audio files so subsequent plays jump directly to Web Speech API
const unavailableAudioFiles = new Set<string>();

function resolveAudioUrl(audioFile: string): string {
  if (/^(?:https?:|data:|blob:)/i.test(audioFile)) {
    return audioFile;
  }
  return resolveBundledAssetUrl(audioFile);
}

function clampRate(rate: number): number {
  return Math.max(0.5, Math.min(2.0, rate));
}

export function useAudio(): UseAudioResult {
  const hasSpeech =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';
  const isSupported =
    hasSpeech || (typeof window !== 'undefined' && typeof Audio !== 'undefined');

  const [playingId, setPlayingId] = useState<string | null>(null);
  const [hasJapaneseVoice, setHasJapaneseVoice] = useState<boolean>(() => {
    if (!hasSpeech) return false;
    return pickJapaneseVoice(window.speechSynthesis.getVoices()) !== null;
  });

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const playIdRef = useRef(0);

  useEffect(() => {
    if (!hasSpeech) return;

    const synth = window.speechSynthesis;
    const syncVoices = () => {
      setHasJapaneseVoice(pickJapaneseVoice(synth.getVoices()) !== null);
    };

    syncVoices();
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', syncVoices);
      return () => synth.removeEventListener('voiceschanged', syncVoices);
    }

    const previousHandler = synth.onvoiceschanged;
    synth.onvoiceschanged = syncVoices;
    return () => {
      if (synth.onvoiceschanged === syncVoices) {
        synth.onvoiceschanged = previousHandler;
      }
    };
  }, [hasSpeech]);

  const stopInternal = useCallback((): boolean => {
    playIdRef.current += 1;

    if (timeoutRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }

    let didCancelSpeech = false;
    if (hasSpeech) {
      const synth = window.speechSynthesis;
      if (synth.speaking || synth.pending) {
        synth.cancel();
        didCancelSpeech = true;
      }
    }

    utteranceRef.current = null;
    setPlayingId(null);
    return didCancelSpeech;
  }, [hasSpeech]);

  const stop = useCallback(() => {
    stopInternal();
  }, [stopInternal]);

  useEffect(() => {
    return () => {
      stopInternal();
    };
  }, [stopInternal]);

  const speakWithWebSpeech = useCallback(
    (
      text: string,
      rate: number,
      playId: number,
      deferAfterCancel: boolean,
    ) => {
      if (!hasSpeech || !text.trim()) {
        if (playIdRef.current === playId) {
          setPlayingId(null);
        }
        return;
      }

      const synth = window.speechSynthesis;
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'ja-JP';
      utterance.rate = clampRate(rate);

      const voice = pickJapaneseVoice(synth.getVoices());
      if (voice) {
        utterance.voice = voice;
      }

      const clearIfCurrent = () => {
        if (playIdRef.current === playId) {
          utteranceRef.current = null;
          setPlayingId(null);
        }
      };

      utterance.onend = clearIfCurrent;
      utterance.onerror = clearIfCurrent;
      utteranceRef.current = utterance;

      if (synth.paused) {
        synth.resume();
      }

      if (deferAfterCancel && typeof window !== 'undefined') {
        timeoutRef.current = window.setTimeout(() => {
          timeoutRef.current = null;
          if (playIdRef.current === playId) {
            synth.speak(utterance);
          }
        }, 20);
      } else {
        synth.speak(utterance);
      }
    },
    [hasSpeech],
  );

  const play = useCallback(
    (text: string, audioFileOrOptions?: string | PlayOptions) => {
      const opts: PlayOptions =
        typeof audioFileOrOptions === 'string'
          ? { audioFile: audioFileOrOptions }
          : (audioFileOrOptions ?? {});

      const { audioFile, rate = 1.0, id = text } = opts;
      if (!text.trim() && !audioFile) {
        return;
      }

      const didCancelSpeech = stopInternal();
      const playId = ++playIdRef.current;
      setPlayingId(id);

      const resolvedAudioUrl = audioFile ? resolveAudioUrl(audioFile) : undefined;

      if (
        resolvedAudioUrl &&
        !unavailableAudioFiles.has(resolvedAudioUrl) &&
        typeof Audio !== 'undefined'
      ) {
        const audio = new Audio(resolvedAudioUrl);
        audio.playbackRate = clampRate(rate);
        audioRef.current = audio;

        let fellBack = false;
        const fallbackToTts = () => {
          if (fellBack) return;
          fellBack = true;
          unavailableAudioFiles.add(resolvedAudioUrl);
          audio.onended = null;
          audio.onerror = null;
          if (audioRef.current === audio) {
            audioRef.current = null;
          }
          if (playIdRef.current !== playId) {
            return;
          }
          speakWithWebSpeech(text, rate, playId, false);
        };

        audio.onended = () => {
          if (playIdRef.current === playId) {
            audioRef.current = null;
            setPlayingId(null);
          }
        };
        audio.onerror = fallbackToTts;
        audio.play().catch(fallbackToTts);
        return;
      }

      speakWithWebSpeech(text, rate, playId, didCancelSpeech);
    },
    [speakWithWebSpeech, stopInternal],
  );

  return {
    play,
    stop,
    isPlaying: playingId !== null,
    playingId,
    isSupported,
    hasJapaneseVoice,
  };
}
