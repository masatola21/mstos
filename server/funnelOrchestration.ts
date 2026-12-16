import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifyScenarioFunnelPhase,
  getSupersededPhasesOnEvent,
  isConsultationLeadEligibleForHumanReplyEducation,
  isEligibleSourceTypeForConsultationHumanReply,
  normalizeEducationDelaySettings,
  resolvePreferredDeliveryChannels,
} from '../src/utils/followupStarterScenarios.js';
import {
  findManualReplyEvidenceForContact,
  isFormAutoEducationTarget,
  isManualReplyOutboxRecord,
  MANUAL_REPLY_EDUCATION_STOP_REASON,
  shouldStopEducationJobForManualReply,
  type ManualReplyEvidence,
  type OutboxStopCandidate,
} from '../src/utils/stepDeliveryStopPolicy.js';
import {
  buildDealStageDocumentDraftMeta,
  isContractSignedStatus,
  resolveAutoDocumentTypeForDealStage,
  shouldAutoCreateLeadFromInboundEmail,
} from '../src/utils/pipelineHandoff.js';

export interface ContactLineEmailEligibility {
  hasLineDeliverable: boolean;
  hasEmail: boolean;
  preferredChannels: ('line' | 'email')[];
}

/**
 * LINE友だちが現在配信可能（ブロック・フォロー解除・配信停止でない）かを確認する。
 */
export async function isLineFriendDeliverable(
  db: SupabaseClient,
  contact: { id?: string | null; line_user_id?: string | null }
): Promise<boolean> {
  const lineUserId = String(contact?.line_user_id || '').trim();
  if (!lineUserId) return false;
  try {
    const { data: friend, error } = await db
      .from('line_friends')
      .select('status, consent_status')
      .eq('line_user_id', lineUserId)
      .maybeSingle();
    if (error || !friend) return false;
    return friend.status === 'active' && friend.consent_status === 'opted_in';
  } catch {
    return false;
  }
}

/**
 * チャネル設定 ('line' | 'email' | 'both') に基づき、LINE優先・未連携時メールフォールバックの配信チャネルを解決する。
 */
export async function resolveContactDeliveryChannels(
  db: SupabaseClient,
  contact: { id?: string | null; line_user_id?: string | null; email?: string | null; email_consent_status?: string | null },
  channelSetting?: string | null
): Promise<ContactLineEmailEligibility> {
  const email = String(contact?.email || '').trim();
  const hasEmail = Boolean(email) && contact?.email_consent_status !== 'opted_out';
  const hasLineDeliverable = await isLineFriendDeliverable(db, contact);
  const preferredChannels = resolvePreferredDeliveryChannels({
    channelSetting,
    hasLineDeliverable,
    hasEmail,
  });
  return { hasLineDeliverable, hasEmail, preferredChannels };
}

/**
 * 連絡先が現在保持しているLINE分岐タグ・予約/診断/資料タグを取得する。
 */
export async function getContactBranchTags(
  db: SupabaseClient,
  contact: { id?: string | null; line_user_id?: string | null }
): Promise<string[]> {
  const tags = new Set<string>();
  try {
    if (contact?.id) {
      const { data: cTags } = await db
        .from('contact_tags')
        .select('tag_id')
        .eq('contact_id', contact.id);
      for (const row of cTags || []) {
        if (typeof row.tag_id === 'string' && row.tag_id.trim()) {
          tags.add(row.tag_id.trim());
        }
      }
    }

    let lineFriendId: string | null = null;
    if (contact?.line_user_id) {
      const { data: lf } = await db
        .from('line_friends')
        .select('id')
        .eq('line_user_id', contact.line_user_id)
        .maybeSingle();
      lineFriendId = lf?.id || null;
    } else if (contact?.id) {
      const { data: lf } = await db
        .from('line_friends')
        .select('id')
        .eq('contact_id', contact.id)
        .maybeSingle();
      lineFriendId = lf?.id || null;
    }

    if (lineFriendId) {
      const { data: friendTags } = await db
        .from('line_friend_tags')
        .select('tag_id, line_tags(name)')
        .eq('line_friend_id', lineFriendId);
      for (const row of friendTags || []) {
        const joined = (row as any).line_tags;
        const name = Array.isArray(joined) ? joined[0]?.name : joined?.name;
        if (typeof name === 'string' && name.trim()) {
          tags.add(name.trim());
        }
      }
    }
  } catch (err) {
    console.warn('[FunnelOrchestration] getContactBranchTags warning:', err);
  }
  return Array.from(tags);
}

/**
 * すでに「個別相談予約済み」「面談実施/予約日あり」「商談進行・成約・失注済み」の連絡先に対してのみ
 * 教育ステップ（7話）および未回答リマインドを停止する。
 * ※ A案（長期育成型）に基づき、診断完了・資料請求・相談フォーム送信のみでは停止せず、
 *    各直後フォロー完了後（+4日後〜）から長期教育へ合流させる。
 */
export async function hasContactAlreadyProgressedBeyondNurturing(
  db: SupabaseClient,
  contactId: string,
  companyId?: string | null
): Promise<{ progressed: boolean; reason: string }> {
  try {
    const [leadRes, tagRes, branchTags] = await Promise.all([
      db
        .from('leads')
        .select('id, status, meeting_date')
        .eq('contact_id', contactId)
        .order('created_at', { ascending: false })
        .limit(1),
      db
        .from('contact_tags')
        .select('tag_id')
        .eq('contact_id', contactId)
        .eq('tag_id', '個別相談予約済み')
        .limit(1),
      getContactBranchTags(db, { id: contactId }),
    ]);

    if ((tagRes.data && tagRes.data.length > 0) || branchTags.includes('個別相談予約済み')) {
      return { progressed: true, reason: '既に個別相談予約済みのため長期教育ステップをスキップ' };
    }

    const latestLead = (leadRes.data || [])[0] as any;
    const progressedLead = latestLead && (
      Boolean(latestLead.meeting_date) ||
      ['面談予約済', '面談実施済', 'ヒアリング済', '商談化', '成約', '受注', '失注', '見送り', '失注・対象外'].includes(
        String(latestLead.status || '').trim()
      )
    )
      ? latestLead
      : null;
    if (progressedLead) {
      return {
        progressed: true,
        reason: `予約済み・商談進行中（${progressedLead.status || progressedLead.meeting_date}）のため教育ステップをスキップ`,
      };
    }

    if (companyId) {
      const { data: comp } = await db
        .from('companies')
        .select('company_name')
        .eq('id', companyId)
        .maybeSingle();
      const compName = String(comp?.company_name || '').trim();
      const isSyntheticPersonalCompany =
        !compName ||
        compName.endsWith('様（個人）') ||
        compName === '新規反響企業（フォーム経由）';

      if (!isSyntheticPersonalCompany) {
        const [{ data: deals }, { data: meetings }] = await Promise.all([
          db
            .from('deals')
            .select('id, proposal_status, meeting_date')
            .eq('company_id', companyId)
            .limit(5),
          db
            .from('customer_service_meetings')
            .select('id')
            .eq('company_id', companyId)
            .limit(1),
        ]);
        if (meetings && meetings.length > 0) {
          return {
            progressed: true,
            reason: '既に面談記録があるため教育ステップをスキップ',
          };
        }
        const progressedDeal = (deals || []).find(
          (d: any) =>
            Boolean(d.meeting_date) ||
            [
              '日程確定',
              '初回面談',
              '面談完了',
              '要件提案',
              '商談中',
              '提案中',
              '見積提示',
              '見積提出',
              '最終交渉',
              '成約',
              '受注',
              '失注',
              '見送り',
              'won',
              'lost',
            ].includes(String(d.proposal_status || '').trim())
        );
        if (progressedDeal) {
          return {
            progressed: true,
            reason: `商談ステージ進行済み（${progressedDeal.proposal_status || progressedDeal.meeting_date}）のため教育ステップをスキップ`,
          };
        }
      }
    }
  } catch (err) {
    console.warn('[FunnelOrchestration] hasContactAlreadyProgressedBeyondNurturing warning:', err);
  }
  return { progressed: false, reason: '' };
}

/**
 * A案（長期育成型）に基づき、LINE登録または分岐到達時点で連絡先が既に入っているルートを判定し、
 * 教育7話の開始シフト日数（基準2日後への加算日数）を返す。
 * - ウェルカム無反応: +0日（2日後〜）
 * - 分岐B/C（個別相談 / 介護保険外開業）: +5日（7日後〜）
 * - 分岐A未回答 / Web相談フォーム: +3日（5日後〜）
 * - 診断完了 / 資料請求完了: +9日（11日後〜）
 */
export async function computeContactEducationDelayShiftDays(
  db: SupabaseClient,
  contact: { id?: string | null; line_user_id?: string | null },
  delayOverrides?: Partial<Record<string, unknown>> | null
): Promise<number> {
  if (!contact?.id) return 0;
  try {
    const delays = normalizeEducationDelaySettings(delayOverrides);
    const [branchTags, diagRes, leadRes] = await Promise.all([
      getContactBranchTags(db, contact),
      db.from('diagnosis_submissions').select('id, form_id').eq('contact_id', contact.id).limit(5),
      db.from('leads').select('status, source').eq('contact_id', contact.id).order('created_at', { ascending: false }).limit(5),
    ]);

    let hasActualDiagnosis = branchTags.includes('診断受検済み');
    let hasMaterialSubmission = branchTags.includes('資料請求');

    if (diagRes.data && diagRes.data.length > 0) {
      const formIds = Array.from(new Set(diagRes.data.map((r: any) => r.form_id).filter(Boolean)));
      if (formIds.length > 0) {
        const { data: forms } = await db
          .from('diagnosis_forms')
          .select('id, public_slug, form_type, name')
          .in('id', formIds);
        for (const f of forms || []) {
          const slug = String(f.public_slug || '');
          const fname = String(f.name || '');
          if (slug === 'material-download' || (slug !== 'contact-inquiry' && slug !== 'business-diagnosis' && fname.includes('資料'))) {
            hasMaterialSubmission = true;
          } else if (
            slug === 'business-diagnosis' ||
            (f.form_type === 'diagnosis' && !['contact-inquiry', 'material-download', 'care-package-inquiry'].includes(slug))
          ) {
            hasActualDiagnosis = true;
          }
        }
      }
    }

    const latestLeadStatus = String(leadRes.data?.[0]?.status || '').trim();
    if (latestLeadStatus === '資料請求') hasMaterialSubmission = true;
    if (latestLeadStatus === '診断申込') hasActualDiagnosis = true;

    if (hasActualDiagnosis && hasMaterialSubmission) {
      return Math.max(delays.diagnosis_completed, delays.material_requested);
    }
    if (hasActualDiagnosis) return delays.diagnosis_completed;
    if (hasMaterialSubmission) return delays.material_requested;
    if (branchTags.includes('選択:個別相談') && branchTags.includes('介護保険外開業')) {
      return Math.max(delays['選択:個別相談'], delays['介護保険外開業']);
    }
    if (branchTags.includes('選択:個別相談')) return delays['選択:個別相談'];
    if (branchTags.includes('介護保険外開業')) return delays['介護保険外開業'];
    if (branchTags.includes('選択:診断')) return delays['選択:診断'];
    if (latestLeadStatus === '相談申込') return delays.public_form_consultation;
  } catch (err) {
    console.warn('[FunnelOrchestration] computeContactEducationDelayShiftDays warning:', err);
  }
  return 0;
}

/**
 * 上位フェーズへの進行イベント時に、手前フェーズの未送信（queued）ジョブを自動停止する。
 */
export async function cancelSupersededQueuedJobs(
  db: SupabaseClient,
  params: { contactId: string; trigger: string; tagName?: string | null }
): Promise<number> {
  if (!params.contactId || !params.trigger) return 0;
  const plan = getSupersededPhasesOnEvent({ trigger: params.trigger, tagName: params.tagName });
  if (plan.cancelPhases.length === 0 && (!plan.cancelSpecificTargets || plan.cancelSpecificTargets.length === 0)) {
    return 0;
  }

  try {
    const { data: queuedJobs, error: jobsErr } = await db
      .from('marketing_automation_jobs')
      .select('id, owner_id, scenario_id')
      .eq('contact_id', params.contactId)
      .eq('status', 'queued');
    if (jobsErr || !queuedJobs || queuedJobs.length === 0) return 0;

    const scenarioIds = Array.from(new Set(queuedJobs.map((j: any) => j.scenario_id).filter(Boolean)));
    if (scenarioIds.length === 0) return 0;

    const { data: scenarioRows, error: scenErr } = await db
      .from('marketing_automation_scenarios')
      .select('owner_id, scenario_id, config')
      .in('scenario_id', scenarioIds);
    if (scenErr || !scenarioRows) return 0;

    const cfgMap = new Map<string, any>();
    for (const r of scenarioRows) {
      cfgMap.set(`${r.owner_id}:${r.scenario_id}`, r.config || {});
      if (!cfgMap.has(r.scenario_id)) cfgMap.set(r.scenario_id, r.config || {});
    }

    const cancelPhaseSet = new Set(plan.cancelPhases);
    const jobIdsToCancel: string[] = [];

    for (const job of queuedJobs) {
      const cfg = cfgMap.get(`${job.owner_id}:${job.scenario_id}`) || cfgMap.get(job.scenario_id) || {};
      const phase = classifyScenarioFunnelPhase(cfg);
      const matchesPhase = cancelPhaseSet.has(phase);
      const matchesSpecific = (plan.cancelSpecificTargets || []).some(
        (t) => t.trigger === cfg.trigger && (!t.targetTag || t.targetTag === cfg.targetTag)
      );
      if (matchesPhase || matchesSpecific) {
        jobIdsToCancel.push(job.id);
      }
    }

    if (jobIdsToCancel.length === 0) return 0;

    const nowIso = new Date().toISOString();
    await db
      .from('marketing_automation_jobs')
      .update({
        status: 'skipped',
        error_message: plan.reason,
        updated_at: nowIso,
      })
      .in('id', jobIdsToCancel)
      .eq('status', 'queued');

    return jobIdsToCancel.length;
  } catch (err) {
    console.warn('[FunnelOrchestration] cancelSupersededQueuedJobs warning:', err);
    return 0;
  }
}

/**
 * Web/LINE個別相談のリードへ人が手動返信（1対1送信）を送った際、
 * 「人の返信から4日後に反応がない方だけ教育7話を開始」の対象になるかを判定する。
 */
export async function checkConsultationHumanReplyEligibility(
  db: SupabaseClient,
  params: {
    contactId: string;
    companyId?: string | null;
    sourceType?: string | null;
    documentId?: string | null;
  }
): Promise<{ eligible: boolean; reason: string }> {
  if (!params.contactId) {
    return { eligible: false, reason: '連絡先IDが未指定のため除外' };
  }
  if (params.documentId) {
    return { eligible: false, reason: '重要書類送信のため個別相談返信トリガーから除外' };
  }
  if (!isEligibleSourceTypeForConsultationHumanReply(params.sourceType)) {
    return { eligible: false, reason: `対象外の送信種別(${params.sourceType || 'unknown'})` };
  }

  try {
    const [progression, branchTags, leadRes, customerRes] = await Promise.all([
      hasContactAlreadyProgressedBeyondNurturing(db, params.contactId, params.companyId),
      getContactBranchTags(db, { id: params.contactId }),
      db
        .from('leads')
        .select('status, source, company_id')
        .eq('contact_id', params.contactId)
        .order('created_at', { ascending: false })
        .limit(5),
      params.companyId
        ? db.from('customers').select('id').eq('company_id', params.companyId).limit(1)
        : Promise.resolve({ data: [] as any[] }),
    ]);

    const latestLead = leadRes.data?.[0];
    let isExistingCustomer = Boolean(customerRes.data && customerRes.data.length > 0);
    if (!isExistingCustomer && latestLead?.company_id && latestLead.company_id !== params.companyId) {
      const { data: leadCust } = await db
        .from('customers')
        .select('id')
        .eq('company_id', latestLead.company_id)
        .limit(1);
      isExistingCustomer = Boolean(leadCust && leadCust.length > 0);
    }

    const eligible = isConsultationLeadEligibleForHumanReplyEducation({
      hasProgressedBeyondNurturing: progression.progressed,
      isExistingCustomer,
      latestLeadStatus: latestLead?.status,
      latestLeadSource: latestLead?.source,
      branchTags,
    });

    if (!eligible) {
      return {
        eligible: false,
        reason: progression.progressed
          ? progression.reason
          : isExistingCustomer
          ? '既存顧客のため教育ステップ対象外'
          : `リードステータス(${latestLead?.status || 'なし'})が個別相談返信フォロー対象外`,
      };
    }
    return { eligible: true, reason: '個別相談リードへの有人返信を確認（4日後から教育7話へ合流）' };
  } catch (err) {
    console.warn('[FunnelOrchestration] checkConsultationHumanReplyEligibility warning:', err);
    return { eligible: false, reason: '判定中にエラーが発生したためスキップ' };
  }
}

async function fetchQueuedEducationJobsSafe(
  db: SupabaseClient,
  filter: { contactIds?: string[]; ownerIds?: string[] },
): Promise<Array<{
  id: string;
  owner_id: string;
  event_key: string | null;
  scenario_id: string;
  contact_id: string;
  channel: string;
  error_message: string | null;
  manual_resumed_at?: string | null;
}>> {
  const buildQuery = (includeManualResumedAt: boolean) => {
    const cols = includeManualResumedAt
      ? 'id, owner_id, event_key, scenario_id, contact_id, channel, error_message, manual_resumed_at'
      : 'id, owner_id, event_key, scenario_id, contact_id, channel, error_message';
    let q = db.from('marketing_automation_jobs').select(cols).eq('status', 'queued');
    if (filter.ownerIds && filter.ownerIds.length > 0) {
      q = q.in('owner_id', filter.ownerIds);
    }
    if (filter.contactIds && filter.contactIds.length > 0) {
      q = q.in('contact_id', filter.contactIds);
    }
    return q.limit(500);
  };

  let res = await buildQuery(true);
  if (res.error && String(res.error.message || '').includes('manual_resumed_at')) {
    res = await buildQuery(false);
  }
  if (res.error || !Array.isArray(res.data)) {
    return [];
  }
  return res.data as any[];
}

/**
 * 送信履歴（communication_outbox）に手動返信メール（自動配信以外の email / sent）が存在するか確認する。
 */
export async function hasManualReplyEmailInOutbox(
  db: SupabaseClient,
  contact: { id?: string | null; email?: string | null },
  ownerIds?: string[],
): Promise<ManualReplyEvidence | null> {
  const contactId = String(contact?.id || '').trim();
  let email = String(contact?.email || '').trim();

  if (!contactId && !email) return null;

  try {
    if (contactId && contact?.email === undefined) {
      const { data: contactRow } = await db
        .from('contacts')
        .select('email')
        .eq('id', contactId)
        .maybeSingle();
      if (contactRow?.email) {
        email = String(contactRow.email).trim();
      }
    }

    const emailLower = email.toLowerCase();
    const outboxRows: OutboxStopCandidate[] = [];

    if (contactId) {
      let qById = db
        .from('communication_outbox')
        .select('id, channel, status, source_type, recipient_contact_id, recipient_address, sent_at, created_at')
        .eq('channel', 'email')
        .eq('status', 'sent')
        .eq('recipient_contact_id', contactId)
        .order('sent_at', { ascending: false })
        .limit(30);
      if (ownerIds && ownerIds.length > 0) {
        qById = qById.in('owner_id', ownerIds);
      }
      const { data } = await qById;
      if (Array.isArray(data)) outboxRows.push(...data);
    }

    if (emailLower) {
      let qByEmail = db
        .from('communication_outbox')
        .select('id, channel, status, source_type, recipient_contact_id, recipient_address, sent_at, created_at')
        .eq('channel', 'email')
        .eq('status', 'sent')
        .ilike('recipient_address', emailLower)
        .order('sent_at', { ascending: false })
        .limit(30);
      if (ownerIds && ownerIds.length > 0) {
        qByEmail = qByEmail.in('owner_id', ownerIds);
      }
      const { data } = await qByEmail;
      if (Array.isArray(data)) outboxRows.push(...data);
    }

    return findManualReplyEvidenceForContact(outboxRows, { id: contactId, email: emailLower });
  } catch (err) {
    console.warn('[FunnelOrchestration] hasManualReplyEmailInOutbox warning:', err);
    return null;
  }
}

/**
 * 特定連絡先（同一メールアドレスの連絡先含む）の待機中フォーム自動教育ジョブを停止（skipped）する。
 */
export async function stopQueuedAutoEducationJobsForContact(
  db: SupabaseClient,
  contact: { id?: string | null; email?: string | null },
  options?: {
    ownerIds?: string[];
    reason?: string;
    sentAtIso?: string | null;
    forceEvenWithoutOutboxQuery?: boolean;
  },
): Promise<{ stoppedCount: number; stoppedJobIds: string[] }> {
  const contactId = String(contact?.id || '').trim();
  let email = String(contact?.email || '').trim();

  if (!contactId && !email) {
    return { stoppedCount: 0, stoppedJobIds: [] };
  }

  try {
    if (contactId && contact?.email === undefined) {
      const { data: contactRow } = await db
        .from('contacts')
        .select('email')
        .eq('id', contactId)
        .maybeSingle();
      if (contactRow?.email) {
        email = String(contactRow.email).trim();
      }
    }

    const emailLower = email.toLowerCase();
    const targetContactIds = new Set<string>();
    if (contactId) targetContactIds.add(contactId);

    if (emailLower) {
      const { data: sameEmailContacts } = await db
        .from('contacts')
        .select('id')
        .ilike('email', emailLower)
        .limit(20);
      for (const c of sameEmailContacts || []) {
        if (c?.id) targetContactIds.add(String(c.id));
      }
    }

    if (targetContactIds.size === 0) {
      return { stoppedCount: 0, stoppedJobIds: [] };
    }

    const queuedJobs = await fetchQueuedEducationJobsSafe(db, {
      contactIds: Array.from(targetContactIds),
      ownerIds: options?.ownerIds,
    });
    if (queuedJobs.length === 0) {
      return { stoppedCount: 0, stoppedJobIds: [] };
    }

    let evidence: ManualReplyEvidence | null = null;
    if (options?.forceEvenWithoutOutboxQuery) {
      const sentIso = options.sentAtIso || new Date().toISOString();
      const sentMs = Date.parse(sentIso);
      evidence = {
        matched: true,
        outboxId: null,
        sourceType: 'manual_email',
        sentAtIso: sentIso,
        sentAtMs: Number.isFinite(sentMs) ? sentMs : Date.now(),
      };
    } else {
      evidence = await hasManualReplyEmailInOutbox(db, { id: contactId, email }, options?.ownerIds);
      if (!evidence?.matched && options?.sentAtIso) {
        const sentMs = Date.parse(options.sentAtIso);
        evidence = {
          matched: true,
          outboxId: null,
          sourceType: 'manual_email',
          sentAtIso: options.sentAtIso,
          sentAtMs: Number.isFinite(sentMs) ? sentMs : Date.now(),
        };
      }
    }

    if (!evidence?.matched) {
      return { stoppedCount: 0, stoppedJobIds: [] };
    }

    const scenarioIds = Array.from(new Set(queuedJobs.map((j) => j.scenario_id).filter(Boolean)));
    const scenCfgMap = new Map<string, any>();
    if (scenarioIds.length > 0) {
      const { data: scenarioRows } = await db
        .from('marketing_automation_scenarios')
        .select('owner_id, scenario_id, config')
        .in('scenario_id', scenarioIds);
      for (const r of scenarioRows || []) {
        scenCfgMap.set(`${r.owner_id}:${r.scenario_id}`, r.config || {});
        if (!scenCfgMap.has(r.scenario_id)) scenCfgMap.set(r.scenario_id, r.config || {});
      }
    }

    const stopReason = options?.reason || MANUAL_REPLY_EDUCATION_STOP_REASON;
    const jobIdsToStop: string[] = [];

    for (const job of queuedJobs) {
      const cfg = scenCfgMap.get(`${job.owner_id}:${job.scenario_id}`) || scenCfgMap.get(job.scenario_id) || {};
      const decision = shouldStopEducationJobForManualReply({
        job,
        scenario: {
          trigger: cfg.trigger,
          targetTag: cfg.targetTag,
          name: cfg.name,
          phase: classifyScenarioFunnelPhase(cfg),
        },
        manualReplyEvidence: evidence,
      });
      if (decision.stop) {
        jobIdsToStop.push(job.id);
      }
    }

    if (jobIdsToStop.length === 0) {
      return { stoppedCount: 0, stoppedJobIds: [] };
    }

    const nowIso = new Date().toISOString();
    await db
      .from('marketing_automation_jobs')
      .update({
        status: 'skipped',
        error_message: stopReason,
        updated_at: nowIso,
      })
      .in('id', jobIdsToStop)
      .eq('status', 'queued');

    return { stoppedCount: jobIdsToStop.length, stoppedJobIds: jobIdsToStop };
  } catch (err) {
    console.warn('[FunnelOrchestration] stopQueuedAutoEducationJobsForContact warning:', err);
    return { stoppedCount: 0, stoppedJobIds: [] };
  }
}

/**
 * 既存の待機中（queued）フォーム自動教育ジョブを一括点検し、
 * 送信履歴に手動返信メール（自動配信以外）がある相手（例：既存の手動返信済みリード）のジョブを停止する。
 */
export async function stopQueuedAutoEducationJobsForManualRepliedContacts(
  db: SupabaseClient,
  ownerIds?: string[],
): Promise<{ checkedCount: number; stoppedCount: number }> {
  try {
    const queuedJobs = await fetchQueuedEducationJobsSafe(db, { ownerIds });
    if (queuedJobs.length === 0) {
      return { checkedCount: 0, stoppedCount: 0 };
    }

    const scenarioIds = Array.from(new Set(queuedJobs.map((j) => j.scenario_id).filter(Boolean)));
    const scenCfgMap = new Map<string, any>();
    if (scenarioIds.length > 0) {
      const { data: scenarioRows } = await db
        .from('marketing_automation_scenarios')
        .select('owner_id, scenario_id, config')
        .in('scenario_id', scenarioIds);
      for (const r of scenarioRows || []) {
        scenCfgMap.set(`${r.owner_id}:${r.scenario_id}`, r.config || {});
        if (!scenCfgMap.has(r.scenario_id)) scenCfgMap.set(r.scenario_id, r.config || {});
      }
    }

    const candidateJobs = queuedJobs.filter((job) => {
      const cfg = scenCfgMap.get(`${job.owner_id}:${job.scenario_id}`) || scenCfgMap.get(job.scenario_id) || {};
      return isFormAutoEducationTarget({
        eventKey: job.event_key,
        trigger: cfg.trigger,
        targetTag: cfg.targetTag,
        name: cfg.name,
        phase: classifyScenarioFunnelPhase(cfg),
      });
    });

    if (candidateJobs.length === 0) {
      return { checkedCount: queuedJobs.length, stoppedCount: 0 };
    }

    const contactIds = Array.from(new Set(candidateJobs.map((j) => j.contact_id).filter(Boolean)));
    const { data: contactRows } = contactIds.length > 0
      ? await db.from('contacts').select('id, email').in('id', contactIds)
      : { data: [] as any[] };
    const contactsById = new Map<string, { id: string; email?: string | null }>();
    const emailSet = new Set<string>();
    for (const c of contactRows || []) {
      if (c?.id) {
        contactsById.set(String(c.id), c);
        const e = String(c.email || '').trim().toLowerCase();
        if (e) emailSet.add(e);
      }
    }

    const outboxCandidates: OutboxStopCandidate[] = [];
    const outboxOwnerIds = ownerIds && ownerIds.length > 0
      ? ownerIds
      : Array.from(new Set(candidateJobs.map((j) => j.owner_id).filter(Boolean)));

    if (contactIds.length > 0) {
      let qByContacts = db
        .from('communication_outbox')
        .select('id, owner_id, channel, status, source_type, recipient_contact_id, recipient_address, sent_at, created_at')
        .eq('channel', 'email')
        .eq('status', 'sent')
        .in('recipient_contact_id', contactIds)
        .limit(500);
      if (outboxOwnerIds.length > 0) {
        qByContacts = qByContacts.in('owner_id', outboxOwnerIds);
      }
      const { data } = await qByContacts;
      if (Array.isArray(data)) outboxCandidates.push(...data);
    }

    if (emailSet.size > 0) {
      const emailArray = Array.from(emailSet).slice(0, 200);
      let qByEmails = db
        .from('communication_outbox')
        .select('id, owner_id, channel, status, source_type, recipient_contact_id, recipient_address, sent_at, created_at')
        .eq('channel', 'email')
        .eq('status', 'sent')
        .in('recipient_address', emailArray)
        .limit(500);
      if (outboxOwnerIds.length > 0) {
        qByEmails = qByEmails.in('owner_id', outboxOwnerIds);
      }
      const { data } = await qByEmails;
      if (Array.isArray(data)) outboxCandidates.push(...data);

      // 大文字混在アドレスへのフォールバック（小規模リスト時のみ直近送信済みメールを補助取得）
      let qRecent = db
        .from('communication_outbox')
        .select('id, owner_id, channel, status, source_type, recipient_contact_id, recipient_address, sent_at, created_at')
        .eq('channel', 'email')
        .eq('status', 'sent')
        .order('sent_at', { ascending: false })
        .limit(500);
      if (outboxOwnerIds.length > 0) {
        qRecent = qRecent.in('owner_id', outboxOwnerIds);
      }
      const { data: recentData } = await qRecent;
      if (Array.isArray(recentData)) {
        for (const r of recentData) {
          if (isManualReplyOutboxRecord(r)) {
            outboxCandidates.push(r);
          }
        }
      }
    }

    const jobIdsToStop: string[] = [];
    for (const job of candidateJobs) {
      const contact = contactsById.get(job.contact_id) || { id: job.contact_id, email: null };
      const evidence = findManualReplyEvidenceForContact(outboxCandidates, contact);
      if (!evidence?.matched) continue;

      const cfg = scenCfgMap.get(`${job.owner_id}:${job.scenario_id}`) || scenCfgMap.get(job.scenario_id) || {};
      const decision = shouldStopEducationJobForManualReply({
        job,
        scenario: {
          trigger: cfg.trigger,
          targetTag: cfg.targetTag,
          name: cfg.name,
          phase: classifyScenarioFunnelPhase(cfg),
        },
        manualReplyEvidence: evidence,
      });
      if (decision.stop) {
        jobIdsToStop.push(job.id);
      }
    }

    if (jobIdsToStop.length === 0) {
      return { checkedCount: candidateJobs.length, stoppedCount: 0 };
    }

    const nowIso = new Date().toISOString();
    await db
      .from('marketing_automation_jobs')
      .update({
        status: 'skipped',
        error_message: MANUAL_REPLY_EDUCATION_STOP_REASON,
        updated_at: nowIso,
      })
      .in('id', jobIdsToStop)
      .eq('status', 'queued');

    return { checkedCount: candidateJobs.length, stoppedCount: jobIdsToStop.length };
  } catch (err) {
    console.warn('[FunnelOrchestration] stopQueuedAutoEducationJobsForManualRepliedContacts warning:', err);
    return { checkedCount: 0, stoppedCount: 0 };
  }
}

function getTodayIsoJst(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
}

function getDefaultDueIsoDate(): string {
  const now = new Date();
  const nextMonthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 0));
  return nextMonthEnd.toISOString().slice(0, 10);
}

/**
 * LINE受信テキストメッセージ時に、まだリードが未登録の連絡先・友だちについてリードを自動作成する（冪等）。
 */
export async function ensureLeadFromLineInboundMessage(
  db: SupabaseClient,
  params: {
    lineUserId: string;
    messageText?: string | null;
    ownerId?: string | null;
  },
): Promise<{ created: boolean; leadId: string | null; contactId: string | null }> {
  const lineUserId = String(params.lineUserId || '').trim();
  const ownerId = String(params.ownerId || '').trim();
  if (!lineUserId || !ownerId) {
    return { created: false, leadId: null, contactId: null };
  }

  try {
    let contactQuery = db
      .from('contacts')
      .select('id, company_id, full_name, owner_id')
      .eq('line_user_id', lineUserId)
      .order('created_at', { ascending: false })
      .limit(1);
    const { data: contactRows } = await contactQuery;
    let contact = contactRows?.[0] || null;

    if (!contact) {
      const { data: friendRow } = await db
        .from('line_friends')
        .select('display_name, contact_id')
        .eq('line_user_id', lineUserId)
        .maybeSingle();

      if (friendRow?.contact_id) {
        const { data: linkedContact } = await db
          .from('contacts')
          .select('id, company_id, full_name, owner_id')
          .eq('id', friendRow.contact_id)
          .maybeSingle();
        if (linkedContact) contact = linkedContact;
      }

      if (!contact) {
        const displayName =
          String(friendRow?.display_name || '').trim() || `LINE友だち (${lineUserId.slice(0, 8)})`;
        const { data: createdContact } = await db
          .from('contacts')
          .insert({
            owner_id: ownerId,
            full_name: displayName,
            line_user_id: lineUserId,
            source: 'LINE友だち',
          })
          .select('id, company_id, full_name, owner_id')
          .single();
        if (createdContact) {
          contact = createdContact;
          await db
            .from('line_friends')
            .update({ contact_id: createdContact.id })
            .eq('line_user_id', lineUserId)
            .is('contact_id', null);
        }
      }
    }

    if (!contact?.id) {
      return { created: false, leadId: null, contactId: null };
    }

    const { data: existingLead } = await db
      .from('leads')
      .select('id')
      .eq('contact_id', contact.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingLead?.id) {
      return { created: false, leadId: String(existingLead.id), contactId: String(contact.id) };
    }

    const snippet = String(params.messageText || '').trim().slice(0, 300);
    const { data: createdLead, error: leadErr } = await db
      .from('leads')
      .insert({
        owner_id: contact.owner_id || ownerId,
        contact_id: contact.id,
        company_id: contact.company_id || null,
        status: '新規',
        source: 'LINE反響',
        service_type: 'LINEメッセージ',
        priority_channel: 'line',
        notes: snippet ? `LINE受信メッセージより自動登録: ${snippet}` : 'LINE受信メッセージより自動登録',
      })
      .select('id')
      .single();

    if (leadErr || !createdLead) {
      return { created: false, leadId: null, contactId: String(contact.id) };
    }

    return { created: true, leadId: String(createdLead.id), contactId: String(contact.id) };
  } catch (err) {
    console.warn('[FunnelOrchestration] ensureLeadFromLineInboundMessage warning:', err);
    return { created: false, leadId: null, contactId: null };
  }
}

/**
 * 通常の受信メール（TimeRex・noreply・自社送信を除外）から連絡先・リードを自動登録する（冪等）。
 */
export async function ensureLeadFromInboundEmail(
  db: SupabaseClient,
  params: {
    fromRaw: string;
    subject?: string | null;
    textBody?: string | null;
    ownerId?: string | null;
    ownerEmail?: string | null;
    toEmails?: string[] | null;
    inboxMessageId?: string | null;
  },
): Promise<{ created: boolean; leadId: string | null; contactId: string | null }> {
  const ownerId = String(params.ownerId || '').trim();
  if (!ownerId) return { created: false, leadId: null, contactId: null };

  const toList = Array.isArray(params.toEmails) ? params.toEmails : [];
  if (
    toList.some((raw) => {
      const addr = String(raw || '').trim().toLowerCase();
      return (
        addr.includes('ashista@mstcorp.info') ||
        /ashista(\+[^@]+)?@([a-z0-9-]+\.)*resend\.app/i.test(addr)
      );
    })
  ) {
    return { created: false, leadId: null, contactId: null };
  }

  const decision = shouldAutoCreateLeadFromInboundEmail({
    fromRaw: params.fromRaw,
    subject: params.subject,
    textBody: params.textBody,
    ownerEmail: params.ownerEmail,
  });
  if (!decision.shouldCreate) {
    return { created: false, leadId: null, contactId: null };
  }

  try {
    const { data: matchedContacts } = await db
      .from('contacts')
      .select('id, company_id, full_name, owner_id')
      .ilike('email', decision.email)
      .order('created_at', { ascending: false })
      .limit(1);

    let contact = matchedContacts?.[0] || null;

    if (!contact) {
      const { data: createdContact } = await db
        .from('contacts')
        .insert({
          owner_id: ownerId,
          full_name: decision.displayName,
          email: decision.email,
          source: 'メール反響',
        })
        .select('id, company_id, full_name, owner_id')
        .single();
      if (createdContact) {
        contact = createdContact;
      }
    }

    if (!contact?.id) {
      return { created: false, leadId: null, contactId: null };
    }

    if (params.inboxMessageId) {
      await db
        .from('email_inbox_messages')
        .update({ contact_id: contact.id })
        .eq('id', params.inboxMessageId)
        .is('contact_id', null);
    }

    const { data: existingLead } = await db
      .from('leads')
      .select('id')
      .eq('contact_id', contact.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingLead?.id) {
      return { created: false, leadId: String(existingLead.id), contactId: String(contact.id) };
    }

    const subjectSnippet = String(params.subject || '').trim().slice(0, 120);
    const bodySnippet = String(params.textBody || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    const { data: createdLead, error: leadErr } = await db
      .from('leads')
      .insert({
        owner_id: contact.owner_id || ownerId,
        contact_id: contact.id,
        company_id: contact.company_id || null,
        status: '新規',
        source: 'メール反響',
        service_type: subjectSnippet || 'メール問い合わせ',
        priority_channel: 'email',
        notes: [
          '受信メールより自動登録',
          subjectSnippet ? `件名: ${subjectSnippet}` : '',
          bodySnippet ? `概要: ${bodySnippet}` : '',
        ]
          .filter(Boolean)
          .join(' / '),
      })
      .select('id')
      .single();

    if (leadErr || !createdLead) {
      return { created: false, leadId: null, contactId: String(contact.id) };
    }

    return { created: true, leadId: String(createdLead.id), contactId: String(contact.id) };
  } catch (err) {
    console.warn('[FunnelOrchestration] ensureLeadFromInboundEmail warning:', err);
    return { created: false, leadId: null, contactId: null };
  }
}

/**
 * 商談が進行ステージへ進んだ際、対応する重要書類（提案書・見積書・契約書）の下書きを自動作成する（冪等）。
 */
export async function ensureDocumentDraftForDealProgression(
  db: SupabaseClient,
  params: {
    dealId: string;
    nextStatus: string;
    ownerId?: string | null;
  },
): Promise<{ created: boolean; documentId: string | null; documentType: string | null }> {
  const dealId = String(params.dealId || '').trim();
  const docType = resolveAutoDocumentTypeForDealStage(params.nextStatus);
  if (!dealId || !docType) {
    return { created: false, documentId: null, documentType: docType };
  }

  try {
    const { data: deal } = await db
      .from('deals')
      .select('id, owner_id, company_id, lead_id, proposal_plan_name, total_amount, proposal_status')
      .eq('id', dealId)
      .maybeSingle();
    if (!deal) {
      return { created: false, documentId: null, documentType: docType };
    }

    const resolvedOwnerId = String(deal.owner_id || params.ownerId || '').trim();
    if (!resolvedOwnerId) {
      return { created: false, documentId: null, documentType: docType };
    }

    const { data: existingDoc } = await db
      .from('customer_documents')
      .select('id')
      .eq('deal_id', dealId)
      .eq('document_type', docType)
      .neq('status', 'archived')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingDoc?.id) {
      return { created: false, documentId: String(existingDoc.id), documentType: docType };
    }

    let companyName = '';
    if (deal.company_id) {
      const { data: comp } = await db
        .from('companies')
        .select('company_name')
        .eq('id', deal.company_id)
        .maybeSingle();
      companyName = String(comp?.company_name || '').trim();
    }

    let contactId: string | null = null;
    let contactName = '';
    if (deal.lead_id) {
      const { data: leadRow } = await db
        .from('leads')
        .select('contact_id')
        .eq('id', deal.lead_id)
        .maybeSingle();
      if (leadRow?.contact_id) contactId = String(leadRow.contact_id);
    }
    if (!contactId && deal.company_id) {
      const { data: cRow } = await db
        .from('contacts')
        .select('id, full_name')
        .eq('company_id', deal.company_id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cRow?.id) {
        contactId = String(cRow.id);
        contactName = String(cRow.full_name || '').trim();
      }
    } else if (contactId) {
      const { data: cRow } = await db
        .from('contacts')
        .select('full_name')
        .eq('id', contactId)
        .maybeSingle();
      contactName = String(cRow?.full_name || '').trim();
    }

    const meta = buildDealStageDocumentDraftMeta({
      documentType: docType,
      dealName: deal.proposal_plan_name || 'ご提案案件',
      companyName,
      contactName,
      amount: deal.total_amount == null ? null : Number(deal.total_amount),
      stageName: params.nextStatus,
    });

    const { data: createdDoc, error: insertErr } = await db
      .from('customer_documents')
      .insert({
        owner_id: resolvedOwnerId,
        document_type: docType,
        title: meta.title,
        status: 'draft',
        body_html: meta.bodyHtml,
        company_id: deal.company_id || null,
        contact_id: contactId,
        lead_id: deal.lead_id || null,
        deal_id: dealId,
      })
      .select('id')
      .single();

    if (insertErr || !createdDoc) {
      return { created: false, documentId: null, documentType: docType };
    }

    return { created: true, documentId: String(createdDoc.id), documentType: docType };
  } catch (err) {
    console.warn('[FunnelOrchestration] ensureDocumentDraftForDealProgression warning:', err);
    return { created: false, documentId: null, documentType: docType };
  }
}

/**
 * 契約が締結（signed）された際、請求下書き・顧問支援レコード・顧客台帳の登録および配信用連絡先解決を冪等に行う。
 */
export async function ensureContractSignedDownstream(
  db: SupabaseClient,
  params: {
    contractId: string;
    status?: string | null;
    ownerId?: string | null;
  },
): Promise<{
  invoiceCreated: boolean;
  invoiceId: string | null;
  engagementCreated: boolean;
  engagementId: string | null;
  contactId: string | null;
  ownerId: string | null;
}> {
  const contractId = String(params.contractId || '').trim();
  if (!contractId) {
    return {
      invoiceCreated: false,
      invoiceId: null,
      engagementCreated: false,
      engagementId: null,
      contactId: null,
      ownerId: null,
    };
  }

  try {
    const { data: contract } = await db
      .from('customer_contracts')
      .select('*')
      .eq('id', contractId)
      .maybeSingle();

    if (!contract) {
      return {
        invoiceCreated: false,
        invoiceId: null,
        engagementCreated: false,
        engagementId: null,
        contactId: null,
        ownerId: null,
      };
    }

    const effectiveStatus = String(params.status || contract.status || '').trim();
    if (!isContractSignedStatus(effectiveStatus)) {
      return {
        invoiceCreated: false,
        invoiceId: null,
        engagementCreated: false,
        engagementId: null,
        contactId: contract.contact_id ? String(contract.contact_id) : null,
        ownerId: contract.owner_id ? String(contract.owner_id) : null,
      };
    }

    const resolvedOwnerId = String(contract.owner_id || params.ownerId || '').trim();
    if (!resolvedOwnerId) {
      return {
        invoiceCreated: false,
        invoiceId: null,
        engagementCreated: false,
        engagementId: null,
        contactId: null,
        ownerId: null,
      };
    }

    let resolvedContactId: string | null = contract.contact_id ? String(contract.contact_id) : null;
    if (!resolvedContactId && contract.deal_id) {
      const { data: dealRow } = await db
        .from('deals')
        .select('lead_id')
        .eq('id', contract.deal_id)
        .maybeSingle();
      if (dealRow?.lead_id) {
        const { data: leadRow } = await db
          .from('leads')
          .select('contact_id')
          .eq('id', dealRow.lead_id)
          .maybeSingle();
        if (leadRow?.contact_id) resolvedContactId = String(leadRow.contact_id);
      }
    }
    if (!resolvedContactId && contract.company_id) {
      const { data: contactRow } = await db
        .from('contacts')
        .select('id')
        .eq('company_id', contract.company_id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (contactRow?.id) resolvedContactId = String(contactRow.id);
    }

    if (contract.company_id) {
      const nowIso = new Date().toISOString();
      const { data: existingCustomer } = await db
        .from('customers')
        .select('id, contract_status')
        .eq('company_id', contract.company_id)
        .maybeSingle();
      if (!existingCustomer) {
        await db.from('customers').insert({
          company_id: contract.company_id,
          contract_status: '契約中',
          contract_start_date: contract.start_date || getTodayIsoJst(),
          memo: `契約「${contract.title || '契約書'}」締結に伴い自動登録`,
          last_updated_at: nowIso,
        });
      } else if (!existingCustomer.contract_status || existingCustomer.contract_status === '申込済み') {
        await db
          .from('customers')
          .update({ contract_status: '契約中', last_updated_at: nowIso })
          .eq('id', existingCustomer.id);
      }
    }

    // 1. 請求下書きを冪等生成
    let invoiceCreated = false;
    let invoiceId: string | null = null;
    const { data: existingInv } = await db
      .from('customer_invoices')
      .select('id')
      .eq('contract_id', contractId)
      .neq('status', 'canceled')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingInv?.id) {
      invoiceId = String(existingInv.id);
    } else {
      const baseAmount = Math.max(0, Number(contract.amount || 0));
      const taxAmount = Math.floor(baseAmount * 0.1);
      const todayIso = getTodayIsoJst();
      const invNum = `INV-${todayIso.replace(/-/g, '')}-${contractId.replace(/-/g, '').slice(0, 4).toUpperCase()}`;
      const { data: createdInv } = await db
        .from('customer_invoices')
        .insert({
          owner_id: resolvedOwnerId,
          invoice_number: invNum,
          title: `${contract.title || 'ご契約'} ご請求`,
          recipient_name: contract.counterparty_name || null,
          status: 'draft',
          company_id: contract.company_id || null,
          contact_id: resolvedContactId,
          contract_id: contractId,
          product_id: contract.product_id || null,
          amount: baseAmount,
          tax_amount: taxAmount,
          issue_date: todayIso,
          due_date: getDefaultDueIsoDate(),
          notes: '契約締結に伴い請求下書きを自動生成',
        })
        .select('id')
        .single();
      if (createdInv?.id) {
        invoiceId = String(createdInv.id);
        invoiceCreated = true;
      }
    }

    // 2. 顧問・導入支援レコードを冪等生成
    let engagementCreated = false;
    let engagementId: string | null = null;
    const { data: existingEng } = await db
      .from('customer_service_engagements')
      .select('id')
      .eq('contract_id', contractId)
      .neq('status', 'canceled')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingEng?.id) {
      engagementId = String(existingEng.id);
    } else {
      const serviceType =
        contract.contract_type === 'implementation_support' ? 'implementation_support' : 'retainer';
      const { data: createdEng } = await db
        .from('customer_service_engagements')
        .insert({
          owner_id: resolvedOwnerId,
          company_id: contract.company_id || null,
          contact_id: resolvedContactId,
          contract_id: contractId,
          service_type: serviceType,
          title: `${contract.title || '顧問・伴走支援'} 支援計画`,
          status: 'active',
          milestone_data: [],
          support_details: { autoCreatedOnContractSigned: true },
          notes: '契約締結に伴い支援プロジェクトを自動生成',
        })
        .select('id')
        .single();
      if (createdEng?.id) {
        engagementId = String(createdEng.id);
        engagementCreated = true;
      }
    }

    return {
      invoiceCreated,
      invoiceId,
      engagementCreated,
      engagementId,
      contactId: resolvedContactId,
      ownerId: resolvedOwnerId,
    };
  } catch (err) {
    console.warn('[FunnelOrchestration] ensureContractSignedDownstream warning:', err);
    return {
      invoiceCreated: false,
      invoiceId: null,
      engagementCreated: false,
      engagementId: null,
      contactId: null,
      ownerId: null,
    };
  }
}

