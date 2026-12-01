import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  VOICE_MAX_SESSION_MS,
  VOICE_SILENCE_TIMEOUT_MS,
  evaluateVoiceSessionContinuation,
  extractSpeechTranscript,
  formatVoiceElapsed,
  getVoiceAutoStopMessage,
  getVoiceErrorMessage,
  mergeVoiceTranscript,
} from '../src/utils/voiceInputSession.js';

describe('Extended Voice Input Session Tests', () => {
  it('extractSpeechTranscript concatenates all results in the current recognition run', () => {
    const mockResults = {
      length: 3,
      0: { isFinal: true, 0: { transcript: '今月の売上について' } },
      1: { isFinal: true, 0: { transcript: '相談したいのですが、' } },
      2: { isFinal: false, 0: { transcript: '来週の施策は' } },
    };
    assert.equal(
      extractSpeechTranscript(mockResults),
      '今月の売上について相談したいのですが、来週の施策は',
    );
    assert.equal(extractSpeechTranscript(null), '');
  });

  it('mergeVoiceTranscript preserves existing text when appending new spoken segments across pauses', () => {
    assert.equal(mergeVoiceTranscript('', '最初の質問'), '最初の質問');
    assert.equal(mergeVoiceTranscript('前提として、', '続きの質問です'), '前提として、続きの質問です');
    assert.equal(mergeVoiceTranscript('既存の入力', ''), '既存の入力');
  });

  it('evaluateVoiceSessionContinuation keeps session alive across thinking pauses up to silence timeout', () => {
    const start = 1_000_000;
    // User spoke at +10s, now at +35s (25s pause < 60s silence timeout) -> keep alive
    const duringPause = evaluateVoiceSessionContinuation({
      shouldListen: true,
      sessionStartAt: start,
      lastActivityAt: start + 10_000,
      now: start + 35_000,
    });
    assert.deepEqual(duringPause, { keepAlive: true });

    // Silence reaches 60s -> stop with silence_timeout
    const silenceExpired = evaluateVoiceSessionContinuation({
      shouldListen: true,
      sessionStartAt: start,
      lastActivityAt: start + 10_000,
      now: start + 10_000 + VOICE_SILENCE_TIMEOUT_MS,
    });
    assert.deepEqual(silenceExpired, { keepAlive: false, stopReason: 'silence_timeout' });

    // Active speaking reaches 10 minutes max duration -> stop with max_duration
    const maxDuration = evaluateVoiceSessionContinuation({
      shouldListen: true,
      sessionStartAt: start,
      lastActivityAt: start + VOICE_MAX_SESSION_MS - 1_000,
      now: start + VOICE_MAX_SESSION_MS,
    });
    assert.deepEqual(maxDuration, { keepAlive: false, stopReason: 'max_duration' });

    // Stopped manually -> do not keep alive and no auto-stop reason
    const manualStop = evaluateVoiceSessionContinuation({
      shouldListen: false,
      sessionStartAt: start,
      lastActivityAt: start,
      now: start + 5_000,
    });
    assert.deepEqual(manualStop, { keepAlive: false });
  });

  it('formats elapsed voice input time and error/auto-stop messages cleanly', () => {
    assert.equal(formatVoiceElapsed(0), '0:00');
    assert.equal(formatVoiceElapsed(15), '0:15');
    assert.equal(formatVoiceElapsed(125), '2:05');
    assert.equal(getVoiceErrorMessage('aborted'), null);
    assert.ok(getVoiceErrorMessage('not-allowed')?.includes('許可'));
    assert.ok(getVoiceAutoStopMessage('silence_timeout').includes('60秒'));
    assert.ok(getVoiceAutoStopMessage('max_duration').includes('10分'));
  });

  it('useVoiceInput enables continuous mode and both QuickPresidentDrawer and ChatView use it', () => {
    const hookSource = readFileSync(new URL('../src/hooks/useVoiceInput.ts', import.meta.url), 'utf-8');
    assert.ok(hookSource.includes('recognition.continuous = true'));
    assert.ok(hookSource.includes('recognition.interimResults = true'));
    assert.ok(hookSource.includes('scheduleRestart'));

    const drawerSource = readFileSync(new URL('../src/components/matrix/QuickPresidentDrawer.tsx', import.meta.url), 'utf-8');
    assert.ok(drawerSource.includes('useVoiceInput'));
    assert.ok(drawerSource.includes('discardPending: true'));

    const chatViewSource = readFileSync(new URL('../src/components/ai-president/ChatView.tsx', import.meta.url), 'utf-8');
    assert.ok(chatViewSource.includes('useVoiceInput'));
    assert.ok(chatViewSource.includes('discardPending: true'));
  });
});
