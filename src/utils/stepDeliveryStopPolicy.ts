/**
 * フォーム経由の自動教育（ステップ配信）ジョブ停止判定ロジック
 *
 * 要件:
 * 1. フォーム受付で自動教育ジョブを開始する（現行通り）
 * 2. その相手へ手動返信メールが送信されたら、自動教育ジョブを停止する
 * 3. 停止判定は送信履歴（communication_outbox）に手動返信（自動配信以外）があること
 * 4. 停止後は再開しない。再開は手動操作のみ
 * 5. すでに手動返信済みの相手（既存データ）の待機ジョブも停止対象に含める
 */

export const MANUAL_REPLY_EDUCATION_STOP_REASON =
  '手動返信メール送信済みのため自動教育を停止（再開は手動操作のみ）';

export const MANUAL_RESUME_MARKER_PREFIX = '[手動再開:';

/**
 * communication_outbox.source_type のうち「手動返信（個別メール）ではない自動配信・自動確認・初期一斉営業」
 */
export const AUTOMATIC_OUTBOX_SOURCE_TYPES: ReadonlySet<string> = new Set([
  'marketing_automation',
  'marketing_broadcast',
  'marketing_outreach',
  'marketing_test_send',
  'scenario_step',
  'auto_reply',
  'line_auto_reply',
  'line_reply',
  // 公開フォーム直後の自動確認・サンキューメール
  'material_download',
  'care_package_inquiry',
  'contact_inquiry',
  'diagnosis_submission',
  'intake_thanks',
  // 新規開拓（未接触リードへの初回営業アプローチ）
  'sales_outreach_announcement',
  'muse_sales_outreach',
]);

/**
 * フォーム起点・自動教育に該当するイベント・トリガー・フェーズ
 */
export const FORM_AUTO_EDUCATION_TRIGGERS: ReadonlySet<string> = new Set([
  'diagnosis_completed',
  'material_requested',
  'lead_created',
  'public_form_consultation',
  'line_registered',
  'consultation_human_replied',
]);

export const FORM_AUTO_EDUCATION_PHASES: ReadonlySet<string> = new Set([
  'education_nurturing',
  'diagnosis_followup',
  'material_followup',
  'line_welcome_branch',
]);

export const FORM_AUTO_EDUCATION_EVENT_KEY_PREFIXES = [
  'diagnosis_completed:',
  'material_requested:',
  'lead_created:',
  'public_form_consultation:',
  'line_registered:',
  'education_delayed:',
  'consultation_human_replied:',
] as const;

const LINE_BRANCH_EDUCATION_TAGS: ReadonlySet<string> = new Set([
  '選択:診断',
  '選択:個別相談',
  '介護保険外開業',
]);

/**
 * 送信履歴（communication_outbox）の source_type が自動配信かどうかを判定する
 */
export function isAutomaticOutboxSourceType(sourceType: string | null | undefined): boolean {
  const normalized = String(sourceType || '').trim().toLowerCase();
  if (!normalized) return false;
  if (AUTOMATIC_OUTBOX_SOURCE_TYPES.has(normalized)) return true;
  if (
    normalized.startsWith('marketing_') ||
    normalized.startsWith('auto_') ||
    normalized.startsWith('scenario_')
  ) {
    return true;
  }
  return false;
}

export interface OutboxStopCandidate {
  id?: string | null;
  channel?: string | null;
  status?: string | null;
  source_type?: string | null;
  recipient_contact_id?: string | null;
  recipient_address?: string | null;
  sent_at?: string | null;
  created_at?: string | null;
}

/**
 * communication_outbox の1レコードが「送信済みの手動返信メール」に該当するか判定する
 */
export function isManualReplyOutboxRecord(row: OutboxStopCandidate | null | undefined): boolean {
  if (!row) return false;
  const channel = String(row.channel || '').trim().toLowerCase();
  const status = String(row.status || '').trim().toLowerCase();
  if (channel !== 'email' || status !== 'sent') return false;
  return !isAutomaticOutboxSourceType(row.source_type);
}

/**
 * ジョブまたはシナリオが「フォームからの自動教育（ステップ配信）」対象かどうかを判定する
 * ※ 面談予約リマインド / 商談後フォロー / 契約後フォロー / 営業開拓ステップは停止対象外
 */
export function isFormAutoEducationTarget(input: {
  eventKey?: string | null;
  trigger?: string | null;
  targetTag?: string | null;
  name?: string | null;
  phase?: string | null;
}): boolean {
  const phase = String(input.phase || '').trim();
  if (phase && FORM_AUTO_EDUCATION_PHASES.has(phase)) {
    return true;
  }

  const trigger = String(input.trigger || '').trim();
  const targetTag = String(input.targetTag || '').trim();
  if (trigger && FORM_AUTO_EDUCATION_TRIGGERS.has(trigger)) {
    return true;
  }
  if (trigger === 'tag_added' && LINE_BRANCH_EDUCATION_TAGS.has(targetTag)) {
    return true;
  }

  const eventKey = String(input.eventKey || '').trim();
  if (eventKey) {
    for (const prefix of FORM_AUTO_EDUCATION_EVENT_KEY_PREFIXES) {
      if (eventKey.startsWith(prefix)) {
        return true;
      }
    }
  }

  const name = String(input.name || '').trim();
  if (name.includes('【第') && name.includes('話')) {
    return true;
  }

  return false;
}

export interface ManualReplyEvidence {
  matched: boolean;
  outboxId: string | null;
  sourceType: string | null;
  sentAtIso: string | null;
  sentAtMs: number;
}

/**
 * 指定連絡先（contactId または email）に対して送信履歴上の「手動返信メール」があるか検索する
 */
export function findManualReplyEvidenceForContact(
  outboxRows: readonly OutboxStopCandidate[],
  contact: { id?: string | null; email?: string | null } | null | undefined,
): ManualReplyEvidence | null {
  if (!contact) return null;
  const contactId = String(contact.id || '').trim();
  const emailLower = String(contact.email || '').trim().toLowerCase();
  if (!contactId && !emailLower) return null;

  let latest: ManualReplyEvidence | null = null;
  for (const row of outboxRows) {
    if (!isManualReplyOutboxRecord(row)) continue;

    const rowContactId = String(row.recipient_contact_id || '').trim();
    const rowEmailLower = String(row.recipient_address || '').trim().toLowerCase();
    const idMatch = Boolean(contactId && rowContactId && rowContactId === contactId);
    const emailMatch = Boolean(emailLower && rowEmailLower && rowEmailLower === emailLower);
    if (!idMatch && !emailMatch) continue;

    const sentAtIso = String(row.sent_at || row.created_at || '').trim() || null;
    const sentAtMs = sentAtIso ? Date.parse(sentAtIso) : 0;
    const safeMs = Number.isFinite(sentAtMs) ? sentAtMs : 0;
    if (!latest || safeMs >= latest.sentAtMs) {
      latest = {
        matched: true,
        outboxId: row.id ? String(row.id) : null,
        sourceType: row.source_type ? String(row.source_type) : null,
        sentAtIso,
        sentAtMs: safeMs,
      };
    }
  }

  return latest;
}

/**
 * error_message 内に記録された手動再開マーカー（DBマイグレーション未適用時のフォールバック用）または manual_resumed_at を解決する
 */
export function parseManualResumeTimestamp(job: {
  manual_resumed_at?: string | null;
  error_message?: string | null;
} | null | undefined): string | null {
  if (!job) return null;
  const direct = String(job.manual_resumed_at || '').trim();
  if (direct && Number.isFinite(Date.parse(direct))) {
    return direct;
  }
  const msg = String(job.error_message || '');
  const idx = msg.indexOf(MANUAL_RESUME_MARKER_PREFIX);
  if (idx >= 0) {
    const endIdx = msg.indexOf(']', idx);
    if (endIdx > idx) {
      const candidate = msg.slice(idx + MANUAL_RESUME_MARKER_PREFIX.length, endIdx).trim();
      if (candidate && Number.isFinite(Date.parse(candidate))) {
        return candidate;
      }
    }
  }
  return null;
}

export function formatManualResumeErrorMarker(resumedAtIso: string): string {
  return `${MANUAL_RESUME_MARKER_PREFIX} ${resumedAtIso}] ユーザー手動操作により配信再開`;
}

/**
 * 送信前または一覧・スイープ時の停止判定。
 * - 手動返信メール履歴が無い場合は停止しない。
 * - 手動再開（manual_resumed_at）されていない場合は、過去・新規問わず手動返信履歴があれば停止する。
 * - 手動再開されたジョブは、手動再開時刻より「後」に新たな手動返信メールが送られた場合のみ再停止する。
 */
export function shouldStopEducationJobForManualReply(params: {
  job: {
    event_key?: string | null;
    manual_resumed_at?: string | null;
    error_message?: string | null;
  };
  scenario?: {
    trigger?: string | null;
    targetTag?: string | null;
    name?: string | null;
    phase?: string | null;
  } | null;
  manualReplyEvidence: ManualReplyEvidence | null;
}): { stop: boolean; reason: string } {
  if (!params.manualReplyEvidence?.matched) {
    return { stop: false, reason: '' };
  }

  const isTarget = isFormAutoEducationTarget({
    eventKey: params.job?.event_key,
    trigger: params.scenario?.trigger,
    targetTag: params.scenario?.targetTag,
    name: params.scenario?.name,
    phase: params.scenario?.phase,
  });
  if (!isTarget) {
    return { stop: false, reason: '' };
  }

  const resumedAtIso = parseManualResumeTimestamp(params.job);
  if (resumedAtIso) {
    const resumedMs = Date.parse(resumedAtIso);
    const replyMs = params.manualReplyEvidence.sentAtMs;
    if (Number.isFinite(resumedMs) && replyMs <= resumedMs) {
      return { stop: false, reason: '' };
    }
  }

  return {
    stop: true,
    reason: MANUAL_REPLY_EDUCATION_STOP_REASON,
  };
}
