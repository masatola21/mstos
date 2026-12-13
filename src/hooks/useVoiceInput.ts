import { useCallback, useEffect, useRef, useState } from 'react';

interface UseVoiceInputOptions {
  value: string;
  onChange: (nextValue: string) => void;
  lang?: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function useVoiceInput({ value, onChange, lang = 'ja-JP' }: UseVoiceInputOptions) {
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const manualStopRef = useRef(false);

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition,
    );

  useEffect(() => {
    if (!isListening) {
      setElapsedSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isListening]);

  const stopListening = useCallback((_options?: { discardPending?: boolean }) => {
    manualStopRef.current = true;
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore stop error if recognition already ended
    }
    recognitionRef.current = null;
    setIsListening(false);
  }, []);

  const startListening = useCallback(() => {
    if (!speechSupported || typeof window === 'undefined') {
      setVoiceError('お使いのブラウザは音声入力に対応していません。');
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) {
      setVoiceError('音声認識エンジンを初期化できませんでした。');
      return;
    }

    setVoiceError(null);
    manualStopRef.current = false;

    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      let finalized = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (res?.isFinal && res[0]?.transcript) {
          finalized += res[0].transcript;
        }
      }
      if (finalized.trim()) {
        const base = valueRef.current;
        const spacer = base && !base.endsWith('\n') && !base.endsWith(' ') ? ' ' : '';
        onChangeRef.current(`${base}${spacer}${finalized.trim()}`);
      }
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setVoiceError('マイクの使用が許可されていません。ブラウザの権限設定をご確認ください。');
      } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
        setVoiceError(`音声入力エラー: ${event.error || '認識に失敗しました'}`);
      }
      manualStopRef.current = true;
      setIsListening(false);
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      if (!manualStopRef.current) {
        setIsListening(false);
      }
    };

    try {
      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      setVoiceError('音声入力を開始できませんでした。');
    }
  }, [lang, speechSupported]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  useEffect(() => {
    return () => {
      manualStopRef.current = true;
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, []);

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
