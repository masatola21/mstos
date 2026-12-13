export const MANUAL_REPLY_EDUCATION_STOP_REASON = '個別返信メール送信済みのため自動教育を停止しました';

export interface OutboxStopCandidate {
  id: string;
  channel?: string | null;
  status?: string | null;
  source_type?: string | null;
  recipient_contact_id?: string | null;
  recipient_address?: string | null;
  sent_at?: string | null;
  created_at?: string | null;
}

export interface ManualReplyEvidence {
  matched: boolean;
  outboxId: string | null;
  sentAtIso: string;
  sentAtMs: number;
  sourceType?: string | null;
}

export function formatManualResumeErrorMarker(baseError?: string | null): string {
  const prefix = '[MANUAL_RESUME_REQUIRED]';
  const msg = String(baseError || '').trim();
  return msg.startsWith(prefix) ? msg : `${prefix} ${msg || '手動再開が必要です'}`;
}

export function isAutomaticOutboxSourceType(sourceType?: string | null): boolean {
  const s = String(sourceType || '').trim().toLowerCase();
  if (!s) return false;
  return (
    s.startsWith('automation') ||
    s.startsWith('scenario') ||
    s.startsWith('auto_') ||
    s === 'marketing_automation_job' ||
    s === 'step_delivery' ||
    s === 'instant_reply'
  );
}

export function isManualReplyOutboxRecord(row: {
  source_type?: string | null;
  channel?: string | null;
  status?: string | null;
}): boolean {
  if (!row) return false;
  if (isAutomaticOutboxSourceType(row.source_type)) return false;
  const s = String(row.source_type || '').trim().toLowerCase();
  if (s === 'broadcast' || s === 'bulk') return false;
  return row.status === 'sent' || row.status === 'delivered' || row.status === 'sending';
}

export function findManualReplyEvidenceForContact(
  outboxRows: OutboxStopCandidate[],
  contact: { id?: string | null; email?: string | null },
): ManualReplyEvidence | null {
  const cid = String(contact?.id || '').trim();
  const emailLower = String(contact?.email || '').trim().toLowerCase();
  let latest: ManualReplyEvidence | null = null;

  for (const row of outboxRows || []) {
    if (!isManualReplyOutboxRecord(row)) continue;
    const rowCid = String(row.recipient_contact_id || '').trim();
    const rowEmail = String(row.recipient_address || '').trim().toLowerCase();
    const matchesContact = (cid && rowCid === cid) || (emailLower && rowEmail === emailLower);
    if (!matchesContact) continue;
    const sentAtIso = String(row.sent_at || row.created_at || new Date().toISOString());
    const sentAtMs = Date.parse(sentAtIso) || Date.now();
    if (!latest || sentAtMs >= latest.sentAtMs) {
      latest = {
        matched: true,
        outboxId: row.id || null,
        sentAtIso,
        sentAtMs,
        sourceType: row.source_type || null,
      };
    }
  }
  return latest;
}

export function isFormAutoEducationTarget(params: {
  trigger?: string | null;
  eventKey?: string | null;
  scenarioId?: string | null;
  name?: string | null;
  targetTag?: string | null;
  phase?: string | null;
}): boolean {
  const t = String(params.trigger || '').trim();
  const ev = String(params.eventKey || '').trim();
  const ph = String(params.phase || '').trim();
  return (
    t === 'diagnosis_completed' ||
    t === 'material_requested' ||
    t === 'public_form_consultation' ||
    t === 'line_registered' ||
    ph === 'education_nurturing' ||
    ev.startsWith('education_delayed:')
  );
}

export function shouldStopEducationJobForManualReply(params: {
  job?: { event_key?: string | null; scenario_id?: string | null; status?: string | null; error_message?: string | null } | null;
  scenario?: { trigger?: string | null; name?: string | null; targetTag?: string | null; phase?: string | null } | null;
  trigger?: string | null;
  eventKey?: string | null;
  scenarioId?: string | null;
  hasManualReply?: boolean;
  evidence?: ManualReplyEvidence | null;
  manualReplyEvidence?: ManualReplyEvidence | null;
}): { stop: boolean; reason?: string } {
  const ev = params.manualReplyEvidence ?? params.evidence;
  const hasReply = params.hasManualReply ?? Boolean(ev?.matched);
  if (!hasReply) return { stop: false };
  const errMsg = String(params.job?.error_message || '');
  if (errMsg.startsWith('[MANUAL_RESUME_REQUIRED]')) {
    return { stop: false };
  }
  const isTarget = isFormAutoEducationTarget({
    trigger: params.scenario?.trigger ?? params.trigger,
    eventKey: params.job?.event_key ?? params.eventKey,
    scenarioId: params.job?.scenario_id ?? params.scenarioId,
    name: params.scenario?.name,
    targetTag: params.scenario?.targetTag,
    phase: params.scenario?.phase,
  });
  return isTarget ? { stop: true, reason: MANUAL_REPLY_EDUCATION_STOP_REASON } : { stop: false };
}
