export function formatVoiceElapsed(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds || 0));
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function mergeVoiceDictationText(existing: string, interimOrFinal: string): string {
  const base = String(existing || '');
  const add = String(interimOrFinal || '').trim();
  if (!add) return base;
  if (!base.trim()) return add;
  return base.endsWith('\n') || base.endsWith(' ') ? `${base}${add}` : `${base} ${add}`;
}
