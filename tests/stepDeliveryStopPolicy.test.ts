import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MANUAL_REPLY_EDUCATION_STOP_REASON,
  findManualReplyEvidenceForContact,
  formatManualResumeErrorMarker,
  isAutomaticOutboxSourceType,
  isFormAutoEducationTarget,
  isManualReplyOutboxRecord,
  parseManualResumeTimestamp,
  shouldStopEducationJobForManualReply,
} from '../src/utils/stepDeliveryStopPolicy.js';
import {
  hasManualReplyEmailInOutbox,
  stopQueuedAutoEducationJobsForContact,
  stopQueuedAutoEducationJobsForManualRepliedContacts,
} from '../server/funnelOrchestration.js';

function createMockSupabase(initialTables: Record<string, any[]>) {
  const tables: Record<string, any[]> = Object.fromEntries(
    Object.entries(initialTables).map(([k, rows]) => [k, rows.map((r) => ({ ...r }))]),
  );

  function buildQuery(tableName: string) {
    const filters: Array<(row: any) => boolean> = [];
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitCount: number | null = null;
    let pendingUpdate: Record<string, any> | null = null;
    let singleMode: 'none' | 'single' | 'maybeSingle' = 'none';

    const runSelect = () => {
      let rows = (tables[tableName] || []).filter((r) => filters.every((f) => f(r)));
      if (orderCol) {
        const col = orderCol;
        rows = [...rows].sort((a, b) => {
          const av = String(a?.[col] ?? '');
          const bv = String(b?.[col] ?? '');
          return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (limitCount !== null) {
        rows = rows.slice(0, limitCount);
      }
      if (singleMode === 'maybeSingle') {
        return { data: rows[0] ?? null, error: null };
      }
      if (singleMode === 'single') {
        return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: 'Not found' } };
      }
      return { data: rows.map((r) => ({ ...r })), error: null };
    };

    const runMutation = () => {
      if (pendingUpdate) {
        const updated: any[] = [];
        const all = tables[tableName] || [];
        for (const row of all) {
          if (filters.every((f) => f(row))) {
            Object.assign(row, pendingUpdate);
            updated.push({ ...row });
          }
        }
        return { data: updated, error: null };
      }
      return runSelect();
    };

    const query: any = {
      select: () => query,
      update: (patch: Record<string, any>) => {
        pendingUpdate = patch;
        return query;
      },
      eq: (col: string, val: any) => {
        filters.push((r) => r?.[col] === val);
        return query;
      },
      ilike: (col: string, val: string) => {
        const lower = String(val || '').toLowerCase();
        filters.push((r) => String(r?.[col] || '').toLowerCase() === lower);
        return query;
      },
      in: (col: string, vals: any[]) => {
        const set = new Set(vals);
        filters.push((r) => set.has(r?.[col]));
        return query;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return query;
      },
      limit: (n: number) => {
        limitCount = n;
        return query;
      },
      maybeSingle: async () => {
        singleMode = 'maybeSingle';
        return runMutation();
      },
      single: async () => {
        singleMode = 'single';
        return runMutation();
      },
      then: (resolve: (val: any) => void, reject?: (err: any) => void) => {
        try {
          resolve(runMutation());
        } catch (err) {
          if (reject) reject(err);
        }
      },
    };
    return query;
  }

  return {
    tables,
    from: (tableName: string) => buildQuery(tableName),
  } as any;
}

describe('Form Auto-Education Step Delivery Stop Policy', () => {
  it('distinguishes manual reply emails from automatic delivery source types', () => {
    // 自動配信・自動確認・営業初期配信は手動返信に該当しない
    for (const autoType of [
      'marketing_automation',
      'marketing_broadcast',
      'marketing_outreach',
      'marketing_test_send',
      'scenario_step',
      'auto_reply',
      'line_auto_reply',
      'contact_inquiry',
      'diagnosis_submission',
      'material_download',
      'care_package_inquiry',
      'intake_thanks',
      'sales_outreach_announcement',
      'muse_sales_outreach',
    ]) {
      assert.equal(isAutomaticOutboxSourceType(autoType), true, `Expected ${autoType} to be automatic`);
      assert.equal(
        isManualReplyOutboxRecord({
          channel: 'email',
          status: 'sent',
          source_type: autoType,
        }),
        false,
      );
    }

    // 手動返信（UI送信・問い合わせ返信・Muse承認返信・書類送付等）は手動返信として検出される
    for (const manualType of ['form_announcement', 'announcement_announcement', 'muse_inbox_reply', 'customer_document', null, '']) {
      assert.equal(isAutomaticOutboxSourceType(manualType), false, `Expected ${String(manualType)} to NOT be automatic`);
      assert.equal(
        isManualReplyOutboxRecord({
          channel: 'email',
          status: 'sent',
          source_type: manualType,
        }),
        true,
      );
    }

    // LINE送信や未送信（queued/failed）メールは停止トリガーにしない
    assert.equal(
      isManualReplyOutboxRecord({ channel: 'line', status: 'sent', source_type: 'muse_inbox_reply' }),
      false,
    );
    assert.equal(
      isManualReplyOutboxRecord({ channel: 'email', status: 'queued', source_type: 'form_announcement' }),
      false,
    );
    assert.equal(
      isManualReplyOutboxRecord({ channel: 'email', status: 'failed', source_type: 'form_announcement' }),
      false,
    );
  });

  it('targets form auto-education jobs while leaving booking/meeting/outreach jobs untouched', () => {
    assert.equal(isFormAutoEducationTarget({ trigger: 'diagnosis_completed' }), true);
    assert.equal(isFormAutoEducationTarget({ trigger: 'material_requested' }), true);
    assert.equal(isFormAutoEducationTarget({ trigger: 'lead_created' }), true);
    assert.equal(isFormAutoEducationTarget({ trigger: 'line_registered' }), true);
    assert.equal(isFormAutoEducationTarget({ trigger: 'tag_added', targetTag: '選択:診断' }), true);
    assert.equal(isFormAutoEducationTarget({ eventKey: 'diagnosis_completed:c1:s1:email' }), true);
    assert.equal(isFormAutoEducationTarget({ eventKey: 'education_delayed:line_registered:c1:s1:email' }), true);
    assert.equal(isFormAutoEducationTarget({ phase: 'education_nurturing' }), true);

    assert.equal(isFormAutoEducationTarget({ trigger: 'booking_created', eventKey: 'booking_created:c1:s2:email' }), false);
    assert.equal(isFormAutoEducationTarget({ trigger: 'meeting_completed', eventKey: 'meeting_completed:c1:s3:email' }), false);
    assert.equal(isFormAutoEducationTarget({ trigger: 'outreach_first_sent', eventKey: 'outreach_first_sent:c1:s4:email' }), false);
  });

  it('matches manual reply evidence by contactId or case-insensitive email and honors manual resume only', () => {
    const outbox = [
      {
        id: 'ob-auto',
        channel: 'email',
        status: 'sent',
        source_type: 'contact_inquiry',
        recipient_contact_id: 'contact-hagino',
        recipient_address: 'hagino@sabikan.example.jp',
        sent_at: '2026-12-01T09:00:00Z',
      },
      {
        id: 'ob-manual-1',
        channel: 'email',
        status: 'sent',
        source_type: 'form_announcement',
        recipient_contact_id: null,
        recipient_address: 'Hagino@Sabikan.example.jp',
        sent_at: '2026-12-02T10:00:00Z',
      },
    ];

    const evidence = findManualReplyEvidenceForContact(outbox, {
      id: 'contact-hagino',
      email: 'hagino@sabikan.example.jp',
    });
    assert.ok(evidence?.matched);
    assert.equal(evidence?.outboxId, 'ob-manual-1');

    // 未再開の待機ジョブは停止する
    const stop1 = shouldStopEducationJobForManualReply({
      job: { event_key: 'diagnosis_completed:contact-hagino:scen-1:email', manual_resumed_at: null, error_message: null },
      scenario: { trigger: 'diagnosis_completed', phase: 'education_nurturing' },
      manualReplyEvidence: evidence,
    });
    assert.equal(stop1.stop, true);
    assert.equal(stop1.reason, MANUAL_REPLY_EDUCATION_STOP_REASON);

    // 手動再開したジョブ（再開時刻 2026-12-03）は過去の手動返信（12-02）では再停止しない
    const resumedIso = '2026-12-03T12:00:00Z';
    const marker = formatManualResumeErrorMarker(resumedIso);
    assert.equal(parseManualResumeTimestamp({ error_message: marker }), resumedIso);

    const afterResume = shouldStopEducationJobForManualReply({
      job: { event_key: 'diagnosis_completed:contact-hagino:scen-1:email', manual_resumed_at: null, error_message: marker },
      scenario: { trigger: 'diagnosis_completed', phase: 'education_nurturing' },
      manualReplyEvidence: evidence,
    });
    assert.equal(afterResume.stop, false);

    // 再開後に「新しい」手動返信（12-04）が送られた場合は再度停止する
    const newerEvidence = findManualReplyEvidenceForContact(
      [
        ...outbox,
        {
          id: 'ob-manual-2',
          channel: 'email',
          status: 'sent',
          source_type: 'muse_inbox_reply',
          recipient_contact_id: 'contact-hagino',
          recipient_address: 'hagino@sabikan.example.jp',
          sent_at: '2026-12-04T08:00:00Z',
        },
      ],
      { id: 'contact-hagino', email: 'hagino@sabikan.example.jp' },
    );
    const stopAgain = shouldStopEducationJobForManualReply({
      job: { event_key: 'diagnosis_completed:contact-hagino:scen-1:email', manual_resumed_at: resumedIso },
      scenario: { trigger: 'diagnosis_completed', phase: 'education_nurturing' },
      manualReplyEvidence: newerEvidence,
    });
    assert.equal(stopAgain.stop, true);
  });

  it('retroactively stops existing queued jobs for already-replied contacts (e.g. Sabikan Hagino) and preserves non-education jobs', async () => {
    const ownerId = 'owner-1';
    const mockDb = createMockSupabase({
      contacts: [
        { id: 'c-hagino', email: 'hagino@sabikan.example.jp', full_name: '萩野 様' },
        { id: 'c-hagino-dup', email: 'Hagino@Sabikan.example.jp', full_name: '萩野 様 (重複)' },
        { id: 'c-unreplied', email: 'unreplied@example.jp', full_name: '未返信 様' },
      ],
      marketing_automation_scenarios: [
        {
          owner_id: ownerId,
          scenario_id: 'scen-edu-1',
          config: { name: 'フォーム診断後 自動教育 第1話', trigger: 'diagnosis_completed', phase: 'education_nurturing' },
        },
        {
          owner_id: ownerId,
          scenario_id: 'scen-booking',
          config: { name: '面談予約前日リマインド', trigger: 'booking_created', phase: 'consultation_booking' },
        },
      ],
      marketing_automation_jobs: [
        {
          id: 'job-hagino-edu',
          owner_id: ownerId,
          scenario_id: 'scen-edu-1',
          contact_id: 'c-hagino',
          event_key: 'diagnosis_completed:c-hagino:scen-edu-1:email',
          status: 'queued',
          manual_resumed_at: null,
          error_message: null,
          due_at: '2026-12-20T01:00:00Z',
        },
        {
          id: 'job-hagino-dup-edu',
          owner_id: ownerId,
          scenario_id: 'scen-edu-1',
          contact_id: 'c-hagino-dup',
          event_key: 'material_requested:c-hagino-dup:scen-edu-1:email',
          status: 'queued',
          manual_resumed_at: null,
          error_message: null,
          due_at: '2026-12-21T01:00:00Z',
        },
        {
          id: 'job-hagino-booking',
          owner_id: ownerId,
          scenario_id: 'scen-booking',
          contact_id: 'c-hagino',
          event_key: 'booking_created:c-hagino:scen-booking:email',
          status: 'queued',
          manual_resumed_at: null,
          error_message: null,
          due_at: '2026-12-19T01:00:00Z',
        },
        {
          id: 'job-unreplied-edu',
          owner_id: ownerId,
          scenario_id: 'scen-edu-1',
          contact_id: 'c-unreplied',
          event_key: 'diagnosis_completed:c-unreplied:scen-edu-1:email',
          status: 'queued',
          manual_resumed_at: null,
          error_message: null,
          due_at: '2026-12-20T01:00:00Z',
        },
      ],
      communication_outbox: [
        {
          id: 'ob-hagino-reply',
          owner_id: ownerId,
          channel: 'email',
          status: 'sent',
          source_type: 'form_announcement',
          recipient_contact_id: 'c-hagino',
          recipient_address: 'hagino@sabikan.example.jp',
          sent_at: '2026-12-10T05:00:00Z',
          created_at: '2026-12-10T05:00:00Z',
        },
        {
          id: 'ob-unreplied-auto',
          owner_id: ownerId,
          channel: 'email',
          status: 'sent',
          source_type: 'diagnosis_submission',
          recipient_contact_id: 'c-unreplied',
          recipient_address: 'unreplied@example.jp',
          sent_at: '2026-12-10T04:00:00Z',
          created_at: '2026-12-10T04:00:00Z',
        },
      ],
    });

    const sweepResult = await stopQueuedAutoEducationJobsForManualRepliedContacts(mockDb, [ownerId]);
    assert.equal(sweepResult.stoppedCount, 2);

    const jobs: any[] = mockDb.tables.marketing_automation_jobs;
    assert.equal(jobs.find((j: any) => j.id === 'job-hagino-edu')?.status, 'skipped');
    assert.equal(jobs.find((j: any) => j.id === 'job-hagino-dup-edu')?.status, 'skipped');
    assert.equal(jobs.find((j: any) => j.id === 'job-hagino-edu')?.error_message, MANUAL_REPLY_EDUCATION_STOP_REASON);
    // 予約リマインドと未返信相手のジョブはそのまま待機中
    assert.equal(jobs.find((j: any) => j.id === 'job-hagino-booking')?.status, 'queued');
    assert.equal(jobs.find((j: any) => j.id === 'job-unreplied-edu')?.status, 'queued');

    // 再登録ガード用の outbox 照合
    const hasReply = await hasManualReplyEmailInOutbox(mockDb, { id: 'c-hagino', email: 'hagino@sabikan.example.jp' }, [ownerId]);
    assert.ok(hasReply?.matched);

    // 未返信相手に後から手動返信した場合の即時停止
    mockDb.tables.communication_outbox.push({
      id: 'ob-unreplied-manual',
      owner_id: ownerId,
      channel: 'email',
      status: 'sent',
      source_type: 'announcement_announcement',
      recipient_contact_id: 'c-unreplied',
      recipient_address: 'unreplied@example.jp',
      sent_at: '2026-12-11T09:00:00Z',
      created_at: '2026-12-11T09:00:00Z',
    });
    const immediateStop = await stopQueuedAutoEducationJobsForContact(
      mockDb,
      { id: 'c-unreplied', email: 'unreplied@example.jp' },
      { ownerIds: [ownerId] },
    );
    assert.equal(immediateStop.stoppedCount, 1);
    assert.equal(jobs.find((j: any) => j.id === 'job-unreplied-edu')?.status, 'skipped');
  });

  it('includes database migration with manual_resumed_at, trigger, enqueue guard, and retroactive cleanup', () => {
    const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/20261216000000_stop_auto_education_on_manual_reply.sql');
    assert.equal(fs.existsSync(sqlPath), true);
    const sql = fs.readFileSync(sqlPath, 'utf8');
    assert.ok(sql.includes('manual_resumed_at'));
    assert.ok(sql.includes('trg_stop_auto_education_on_manual_reply'));
    assert.ok(sql.includes('enqueue_marketing_automation_jobs'));
    assert.ok(sql.includes("SET status = 'skipped'"));
  });
});
