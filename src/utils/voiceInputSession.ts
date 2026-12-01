export const VOICE_SILENCE_TIMEOUT_MS = 60_000;
export const VOICE_MAX_SESSION_MS = 10 * 60_000;
export const VOICE_RESTART_DELAY_MS = 120;

export interface SpeechResultLike {
  isFinal?: boolean;
  0?: {
    transcript?: string;
  };
}

export function extractSpeechTranscript(results: ArrayLike<SpeechResultLike> | null | undefined): string {
  if (!results || typeof results.length !== 'number') return '';
  let transcript = '';
  for (let i = 0; i < results.length; i += 1) {
    const piece = results[i]?.[0]?.transcript;
    if (typeof piece === 'string' && piece.length > 0) {
      transcript += piece;
    }
  }
  return transcript;
}

export function mergeVoiceTranscript(baseText: string, sessionTranscript: string): string {
  if (!sessionTranscript) return baseText;
  if (!baseText) return sessionTranscript;
  return `${baseText}${sessionTranscript}`;
}

export type VoiceStopReason = 'silence_timeout' | 'max_duration';

export function evaluateVoiceSessionContinuation(params: {
  shouldListen: boolean;
  now: number;
  lastActivityAt: number;
  sessionStartAt: number;
  silenceTimeoutMs?: number;
  maxSessionMs?: number;
}): { keepAlive: boolean; stopReason?: VoiceStopReason } {
  if (!params.shouldListen) {
    return { keepAlive: false };
  }
  const silenceTimeoutMs = params.silenceTimeoutMs ?? VOICE_SILENCE_TIMEOUT_MS;
  const maxSessionMs = params.maxSessionMs ?? VOICE_MAX_SESSION_MS;

  if (params.now - params.sessionStartAt >= maxSessionMs) {
    return { keepAlive: false, stopReason: 'max_duration' };
  }
  if (params.now - params.lastActivityAt >= silenceTimeoutMs) {
    return { keepAlive: false, stopReason: 'silence_timeout' };
  }
  return { keepAlive: true };
}

export function getVoiceErrorMessage(errorCode: string): string | null {
  switch (errorCode) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'マイクの使用が許可されていません。ブラウザの権限設定をご確認ください。';
    case 'no-speech':
      return '音声を検出できませんでした。マイクに近づいて再度お試しください。';
    case 'audio-capture':
      return 'マイクが見つかりません。機器の接続をご確認ください。';
    case 'network':
      return '音声認識の通信エラーが発生しました。';
    default:
      return '音声認識を完了できませんでした。もう一度お試しください。';
  }
}

export function getVoiceAutoStopMessage(reason: VoiceStopReason): string {
  if (reason === 'max_duration') {
    return '音声入力の連続上限時間（10分）に達したため停止しました。続きを入力する場合はマイクを再度押してください。';
  }
  return '60秒間音声が検出されなかったため、音声入力を終了しました。続きを入力する場合はマイクを再度押してください。';
}

export function formatVoiceElapsed(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
