import { useCallback, useEffect, useRef, useState } from 'react';
import {
  VOICE_MAX_SESSION_MS,
  VOICE_RESTART_DELAY_MS,
  VOICE_SILENCE_TIMEOUT_MS,
  evaluateVoiceSessionContinuation,
  extractSpeechTranscript,
  getVoiceAutoStopMessage,
  getVoiceErrorMessage,
  mergeVoiceTranscript,
} from '../utils/voiceInputSession';

interface UseVoiceInputOptions {
  value: string;
  onChange: (nextValue: string) => void;
  lang?: string;
  silenceTimeoutMs?: number;
  maxSessionMs?: number;
}

interface StopListeningOptions {
  discardPending?: boolean;
}

export function useVoiceInput({
  value,
  onChange,
  lang = 'ja-JP',
  silenceTimeoutMs = VOICE_SILENCE_TIMEOUT_MS,
  maxSessionMs = VOICE_MAX_SESSION_MS,
}: UseVoiceInputOptions) {
  const [isListening, setIsListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const recognitionRef = useRef<any>(null);
  const shouldListenRef = useRef(false);
  const discardPendingRef = useRef(false);
  const baseTextRef = useRef('');
  const sessionTranscriptRef = useRef('');
  const lastEmittedValueRef = useRef(value);
  const currentValueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const sessionStartAtRef = useRef(0);
  const lastActivityAtRef = useRef(0);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    currentValueRef.current = value;
    if (shouldListenRef.current && value !== lastEmittedValueRef.current) {
      // 音声入力中にユーザーが手動編集やクリアを行った場合、その内容を基準テキストとして引き継ぐ
      baseTextRef.current = value;
      sessionTranscriptRef.current = '';
      lastEmittedValueRef.current = value;
    }
  }, [value]);

  const clearTimers = useCallback(() => {
    if (restartTimerRef.current !== null) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (elapsedTimerRef.current !== null) {
      clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
  }, []);

  const stopListening = useCallback(
    (options?: StopListeningOptions) => {
      const discardPending = Boolean(options?.discardPending);
      shouldListenRef.current = false;
      discardPendingRef.current = discardPending;
      clearTimers();

      if (discardPending) {
        baseTextRef.current = '';
        sessionTranscriptRef.current = '';
      }

      const recognition = recognitionRef.current;
      if (recognition) {
        try {
          if (discardPending && typeof recognition.abort === 'function') {
            recognition.abort();
          } else {
            recognition.stop();
          }
        } catch {
          // ignore if already stopped
        }
      }
      setIsListening(false);
      setElapsedSeconds(0);
    },
    [clearTimers],
  );

  useEffect(() => {
    const SpeechRecognition =
      typeof window !== 'undefined'
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    if (!SpeechRecognition) {
      setSpeechSupported(false);
      return;
    }

    setSpeechSupported(true);
    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = lang;

    const scheduleRestart = (attempt = 0) => {
      if (!shouldListenRef.current) return;
      if (restartTimerRef.current !== null) {
        clearTimeout(restartTimerRef.current);
      }
      restartTimerRef.current = setTimeout(() => {
        restartTimerRef.current = null;
        if (!shouldListenRef.current || !recognitionRef.current) return;

        const check = evaluateVoiceSessionContinuation({
          shouldListen: shouldListenRef.current,
          now: Date.now(),
          lastActivityAt: lastActivityAtRef.current,
          sessionStartAt: sessionStartAtRef.current,
          silenceTimeoutMs,
          maxSessionMs,
        });
        if (!check.keepAlive) {
          shouldListenRef.current = false;
          clearTimers();
          setIsListening(false);
          setElapsedSeconds(0);
          if (check.stopReason) {
            setVoiceError(getVoiceAutoStopMessage(check.stopReason));
          }
          return;
        }

        try {
          recognitionRef.current.start();
        } catch {
          if (attempt < 1 && shouldListenRef.current) {
            scheduleRestart(attempt + 1);
          } else {
            shouldListenRef.current = false;
            clearTimers();
            setIsListening(false);
            setElapsedSeconds(0);
            setVoiceError('音声入力を継続できませんでした。もう一度マイクを押してお試しください。');
          }
        }
      }, attempt === 0 ? VOICE_RESTART_DELAY_MS : 320);
    };

    recognition.onresult = (event: any) => {
      if (discardPendingRef.current) return;

      const transcript = extractSpeechTranscript(event?.results);
      sessionTranscriptRef.current = transcript;
      if (transcript.trim().length > 0) {
        lastActivityAtRef.current = Date.now();
      }

      const nextValue = mergeVoiceTranscript(baseTextRef.current, transcript);
      lastEmittedValueRef.current = nextValue;
      onChangeRef.current(nextValue);
      setVoiceError(null);
    };

    recognition.onend = () => {
      if (discardPendingRef.current) {
        discardPendingRef.current = false;
        sessionTranscriptRef.current = '';
        return;
      }

      if (sessionTranscriptRef.current) {
        baseTextRef.current = mergeVoiceTranscript(baseTextRef.current, sessionTranscriptRef.current);
        sessionTranscriptRef.current = '';
      }

      const check = evaluateVoiceSessionContinuation({
        shouldListen: shouldListenRef.current,
        now: Date.now(),
        lastActivityAt: lastActivityAtRef.current,
        sessionStartAt: sessionStartAtRef.current,
        silenceTimeoutMs,
        maxSessionMs,
      });

      if (check.keepAlive) {
        scheduleRestart(0);
        return;
      }

      shouldListenRef.current = false;
      clearTimers();
      setIsListening(false);
      setElapsedSeconds(0);
      if (check.stopReason) {
        setVoiceError(getVoiceAutoStopMessage(check.stopReason));
      }
    };

    recognition.onerror = (event: any) => {
      const code = String(event?.error || '');
      if (code === 'aborted') return;

      if (code === 'no-speech' && shouldListenRef.current) {
        const check = evaluateVoiceSessionContinuation({
          shouldListen: shouldListenRef.current,
          now: Date.now(),
          lastActivityAt: lastActivityAtRef.current,
          sessionStartAt: sessionStartAtRef.current,
          silenceTimeoutMs,
          maxSessionMs,
        });
        if (check.keepAlive) {
          // 沈黙中も上限時間まではエラー表示せず、onend 経由で自動継続する
          return;
        }
        shouldListenRef.current = false;
        clearTimers();
        setIsListening(false);
        setElapsedSeconds(0);
        if (check.stopReason) {
          setVoiceError(getVoiceAutoStopMessage(check.stopReason));
        }
        return;
      }

      shouldListenRef.current = false;
      clearTimers();
      setIsListening(false);
      setElapsedSeconds(0);
      const message = getVoiceErrorMessage(code);
      if (message) {
        setVoiceError(message);
      }
    };

    recognitionRef.current = recognition;

    return () => {
      shouldListenRef.current = false;
      discardPendingRef.current = true;
      clearTimers();
      try {
        recognition.abort();
      } catch {
        // ignore cleanup error
      }
      recognitionRef.current = null;
    };
  }, [clearTimers, lang, maxSessionMs, silenceTimeoutMs]);

  const startListening = useCallback(() => {
    setVoiceError(null);
    if (!recognitionRef.current) {
      setVoiceError('お使いのブラウザは音声入力に対応していません（Chrome・Edge・Safari等でご利用ください）。');
      return;
    }

    discardPendingRef.current = false;
    baseTextRef.current = currentValueRef.current;
    sessionTranscriptRef.current = '';
    lastEmittedValueRef.current = currentValueRef.current;

    const now = Date.now();
    sessionStartAtRef.current = now;
    lastActivityAtRef.current = now;
    shouldListenRef.current = true;

    try {
      recognitionRef.current.start();
      setIsListening(true);
      setElapsedSeconds(0);

      clearTimers();
      elapsedTimerRef.current = setInterval(() => {
        if (!shouldListenRef.current) return;
        const currentNow = Date.now();
        setElapsedSeconds(Math.floor((currentNow - sessionStartAtRef.current) / 1000));

        const check = evaluateVoiceSessionContinuation({
          shouldListen: shouldListenRef.current,
          now: currentNow,
          lastActivityAt: lastActivityAtRef.current,
          sessionStartAt: sessionStartAtRef.current,
          silenceTimeoutMs,
          maxSessionMs,
        });
        if (!check.keepAlive) {
          shouldListenRef.current = false;
          clearTimers();
          try {
            recognitionRef.current?.stop();
          } catch {
            // ignore
          }
          setIsListening(false);
          setElapsedSeconds(0);
          if (check.stopReason) {
            setVoiceError(getVoiceAutoStopMessage(check.stopReason));
          }
        }
      }, 1000);
    } catch {
      shouldListenRef.current = false;
      clearTimers();
      setIsListening(false);
      setElapsedSeconds(0);
      setVoiceError('音声入力を開始できませんでした。少し待ってから再度お試しください。');
    }
  }, [clearTimers, maxSessionMs, silenceTimeoutMs]);

  const toggleListening = useCallback(() => {
    if (!recognitionRef.current) {
      setVoiceError('お使いのブラウザは音声入力に対応していません（Chrome・Edge・Safari等でご利用ください）。');
      return;
    }
    if (isListening) {
      stopListening();
      return;
    }
    startListening();
  }, [isListening, startListening, stopListening]);

  return {
    isListening,
    speechSupported,
    voiceError,
    setVoiceError,
    elapsedSeconds,
    toggleListening,
    stopListening,
  };
}
