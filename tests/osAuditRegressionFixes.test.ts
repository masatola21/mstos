import assert from 'node:assert/strict';
import {
  resolveLineRecipientName,
  resolveLineDisplayBody,
  resolveOutboxDisplayText,
} from '../src/utils/lineMessageDisplay.js';
import {
  reconcileManagedProductsWithCrm,
  countProductsByStatus,
} from '../src/utils/productSyncHelpers.js';
import {
  deduplicateLineFriends,
  computeLineFriendStats,
} from '../src/utils/lineFriendStats.js';
import { summarizeDiagnosisSubmissions } from '../src/utils/diagnosisCountHelpers.js';
import {
  normalizeTaskTitle,
  findDuplicateSystemTaskMatch,
  deduplicateSystemTasks,
  hasDuplicateOpenWorkspaceTask,
  deduplicateWorkspaceTasks,
} from '../src/utils/taskDeduplication.js';
import type { TaskItem } from '../src/types.js';
import type { ManagedProduct } from '../src/types/matrix.js';

// 1. LINE / Outbox placeholder replacement checks
{
  assert.equal(
    resolveLineRecipientName({ contactFullName: '田中 太郎', friendDisplayName: 'タロウ' }),
    '田中 太郎',
  );
  assert.equal(
    resolveLineRecipientName({ contactFullName: '{recipient_name}', friendDisplayName: 'タロウ' }),
    'タロウ',
  );
  assert.equal(
    resolveLineRecipientName({ contactFullName: '', friendDisplayName: '', isAlreadySent: true }),
    'お客様',
  );

  const msg = '{recipient_name} 様\n{company_name} へのご案内です。';
  assert.equal(
    resolveLineDisplayBody(msg, { contactFullName: '佐藤 花子', companyName: '株式会社テスト' }),
    '佐藤 花子 様\n株式会社テスト へのご案内です。',
  );
  assert.equal(
    resolveOutboxDisplayText(msg, { isAlreadySent: true }),
    'お客様 様\n貴社 へのご案内です。',
  );
  assert.ok(!resolveOutboxDisplayText('{name} 様、こんにちは', { isAlreadySent: true }).includes('{name}'));
}

// 2. Product reconciliation and status counts (28/18 mismatch fix)
{
  const makeManaged = (id: string, name: string, status: ManagedProduct['status'] = 'active'): ManagedProduct => ({
    id,
    name,
    code: id,
    category: 'コンサルティング',
    archetype: 'service_project',
    price: 100000,
    pricingModel: 'fixed',
    description: '',
    status,
    customFields: {},
    kpis: { targetRevenue: 1000000, currentRevenue: 0, activeClients: 0 },
    createdAt: 1000,
    updatedAt: 1000,
  });

  const localDefaults = [
    makeManaged('default-1', '経営顧問 スタンダード', 'active'),
    makeManaged('default-2', '新規事業 立ち上げ支援', 'developing'),
    makeManaged('default-3', '旧プラン', 'archived'),
  ];
  const crmRows = [
    { id: 'crm-uuid-1', product_name: '経営顧問　スタンダード', status: 'active', monthly_fee: 150000 },
    { id: 'crm-uuid-4', product_name: 'DX導入パッケージ', status: 'active', initial_fee: 300000 },
  ];

  const reconciled = reconcileManagedProductsWithCrm(localDefaults, crmRows, new Set(), new Set());
  assert.equal(reconciled.length, 4, 'Matching default + CRM product by normalized name must not duplicate');

  const stats = countProductsByStatus(reconciled);
  assert.deepEqual(stats, {
    total: 4,
    active: 2,
    developing: 1,
    archived: 1,
    crmLinked: 2,
  });
}

// 3. LINE friend deduplication and stats
{
  const friends = deduplicateLineFriends([
    { id: '1', line_user_id: 'U123', display_name: '', status: 'active', consent_status: 'opted_in', updated_at: '2026-01-01T00:00:00Z' },
    { id: '2', line_user_id: ' U123 ', display_name: '山田太郎', status: 'active', consent_status: 'opted_in', updated_at: '2026-01-02T00:00:00Z' },
    { id: '3', line_user_id: 'U456', display_name: '鈴木', status: 'blocked', consent_status: 'opted_out', updated_at: '2026-01-02T00:00:00Z' },
    { id: '4', line_user_id: '', display_name: 'Invalid' },
  ]);
  assert.equal(friends.length, 2);
  assert.equal(friends.find((f) => f.line_user_id === 'U123')?.display_name, '山田太郎');

  const stats = computeLineFriendStats(friends);
  assert.deepEqual(stats, { total: 2, active: 1, deliverable: 1, inactive: 1 });
}

// 4. Diagnosis submission summary counts
{
  const summary = summarizeDiagnosisSubmissions(
    [
      { status: 'received' },
      { status: 'reviewing' },
      { status: 'generating' },
      { status: 'completed' },
      { status: 'rejected' },
      { status: 'reported' },
    ],
    6,
  );
  assert.deepEqual(summary, {
    total: 6,
    byStatus: {
      received: 1,
      generating: 2,
      completed: 1,
      reported: 2,
    },
  });
}

// 5. Task deduplication (System tasks + Workspace tasks)
{
  assert.equal(normalizeTaskTitle('  【要対応】  テスト　タスク '), '【要対応】 テスト タスク');

  const systemRows = [
    { id: 's1', title: '【支払督促・要確認】株式会社A 請求書未払い（期限: 2026-12-01）', status: 'todo', priority: 'medium', created_at: '2026-12-01T09:00:00Z' },
    { id: 's2', title: '【支払督促・要確認】株式会社A　請求書未払い（期限: 2026-12-01）', status: 'todo', priority: 'urgent', created_at: '2026-12-01T10:00:00Z' },
    { id: 's3', title: '別件のタスク', status: 'done', priority: 'low', created_at: '2026-12-01T08:00:00Z' },
  ];
  const { tasks: dedupedSys, siblingIdsByCanonicalId } = deduplicateSystemTasks(systemRows);
  assert.equal(dedupedSys.length, 2);
  assert.equal(dedupedSys[0].id, 's2');
  assert.deepEqual(siblingIdsByCanonicalId['s2'], ['s1']);

  assert.ok(
    findDuplicateSystemTaskMatch(
      systemRows,
      '【支払督促・要確認】株式会社A 請求書未払い（期限: 2026-12-01）',
    ),
  );

  const baseTask = (overrides: Partial<TaskItem>): TaskItem => ({
    id: 't-default',
    projectId: '',
    title: '週次レポートを確認する',
    description: '',
    status: 'waiting',
    priority: 'medium',
    assignee: { type: 'human', name: '人間' },
    completionCriteria: '',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  });

  const wsTasks: TaskItem[] = [
    baseTask({ id: 't1', title: 'CRMフォロー: 株式会社A', relatedRecord: { type: 'lead', id: 'lead-1', label: 'A' } }),
    baseTask({ id: 't2', title: 'CRMフォロー: 株式会社A', relatedRecord: { type: 'lead', id: 'lead-1', label: 'A' }, resultNotes: 'メモあり' }),
    baseTask({ id: 't3', title: 'CRMフォロー: 株式会社A', relatedRecord: { type: 'lead', id: 'lead-2', label: 'B' } }),
    baseTask({ id: 't4', title: '同じタイトルの完了タスク', status: 'completed', completedAt: 120000 }),
  ];

  const dedupedWs = deduplicateWorkspaceTasks(wsTasks);
  assert.equal(dedupedWs.length, 3, 'Duplicate open task for same lead-1 collapses, distinct lead-2 remains');
  assert.equal(dedupedWs.find((t) => t.relatedRecord?.id === 'lead-1')?.id, 't2');

  assert.equal(
    hasDuplicateOpenWorkspaceTask(dedupedWs, {
      title: 'CRMフォロー:　株式会社A',
      projectId: '',
      relatedRecord: { type: 'lead', id: 'lead-1', label: 'A' },
    }),
    true,
  );
  assert.equal(
    hasDuplicateOpenWorkspaceTask(dedupedWs, {
      title: '同じタイトルの完了タスク',
      projectId: '',
    }),
    false,
    'Completed task should not block creating a fresh open task with the same title',
  );
}

console.log('osAuditRegressionFixes.test.ts: all assertions passed');
