import assert from 'node:assert/strict';
import {
  resolveLineRecipientName,
  resolveLineDisplayBody,
  resolveOutboxDisplayText,
} from '../src/utils/lineMessageDisplay.js';
import {
  reconcileManagedProductsWithCrm,
  countProductsByStatus,
  summarizeSalesCatalogProducts,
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
import {
  computeTagDictionarySyncStatus,
  normalizeTagLookupName,
} from '../src/utils/tagSyncHelpers.js';
import { UNIFIED_TAG_MASTER } from '../src/constants/tagMaster.js';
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

  // User-reported scenario: 1 open + 2 completed sharing the same title & artifact ID (knowledgeItemId)
  const proposalDuplicates: TaskItem[] = [
    baseTask({
      id: 'prop-done-1',
      title: '商談準備・初回提案資料の作成',
      status: 'completed',
      completedAt: 100_000,
      knowledgeItemId: 'artifact-proposal-1',
      relatedRecord: { type: 'deal', id: 'deal-99', label: '株式会社サンプル' },
    }),
    baseTask({
      id: 'prop-open-1',
      title: '商談準備・初回提案資料の作成',
      status: 'waiting',
      createdAt: 200_000,
      knowledgeItemId: 'artifact-proposal-1',
      relatedRecord: { type: 'deal', id: 'deal-99', label: '株式会社サンプル' },
    }),
    baseTask({
      id: 'prop-done-2',
      title: '商談準備・初回提案資料の作成',
      status: 'completed',
      completedAt: 5_000_000,
      knowledgeItemId: 'artifact-proposal-1',
    }),
  ];
  const dedupedProposals = deduplicateWorkspaceTasks(proposalDuplicates);
  assert.equal(
    dedupedProposals.length,
    1,
    '1 open + 2 completed tasks sharing the same title and artifact must collapse into 1 canonical task',
  );
  assert.equal(dedupedProposals[0].id, 'prop-open-1');
  assert.equal(dedupedProposals[0].status, 'waiting');
  assert.equal(dedupedProposals[0].knowledgeItemId, 'artifact-proposal-1');

  assert.equal(
    hasDuplicateOpenWorkspaceTask(dedupedProposals, {
      title: '商談準備・初回提案資料の作成',
      projectId: '',
      knowledgeItemId: 'artifact-proposal-1',
    }),
    true,
    'Duplicate task sharing title and knowledgeItemId must be blocked',
  );

  const completedOnlyDuplicates = deduplicateWorkspaceTasks([
    baseTask({ id: 'done-a', title: '完了重複テスト', status: 'completed', completedAt: 100_000 }),
    baseTask({ id: 'done-b', title: '完了重複テスト', status: 'completed', completedAt: 9_000_000, resultNotes: '詳細あり' }),
  ]);
  assert.equal(completedOnlyDuplicates.length, 1);
  assert.equal(completedOnlyDuplicates[0].id, 'done-b');

  const crossArtifactDuplicates = deduplicateWorkspaceTasks([
    baseTask({
      id: 'art-1',
      title: '商談準備・初回提案資料の作成',
      status: 'completed',
      knowledgeItemId: 'kn-1',
      artifactUrl: 'https://example.com/proposal/1',
    }),
    baseTask({
      id: 'art-2',
      title: '商談準備・初回提案資料の作成',
      status: 'waiting',
      artifactUrl: 'https://example.com/proposal/1',
    }),
  ]);
  assert.equal(crossArtifactDuplicates.length, 1);
  assert.equal(crossArtifactDuplicates[0].id, 'art-2');
  assert.equal(crossArtifactDuplicates[0].knowledgeItemId, 'kn-1');
}

// 6. Tag dictionary 27/27 sync status and legacy alias repair detection
{
  assert.equal(UNIFIED_TAG_MASTER.length, 27);
  assert.equal(normalizeTagLookupName('見込み客（Ｈｏｔ）'), '見込み客(hot)');

  const tagsWithLegacy26 = UNIFIED_TAG_MASTER.map((m) =>
    m.name === '診断レポート送付済'
      ? { id: 'db-legacy', name: '診断レポート送付済み' }
      : { id: `db-${m.id}`, name: m.name },
  );
  const preRepair = computeTagDictionarySyncStatus(tagsWithLegacy26);
  assert.equal(preRepair.syncedMasterCount, 26);
  assert.equal(preRepair.totalMasterCount, 27);
  assert.equal(preRepair.missingMasterTags[0]?.name, '診断レポート送付済');
  assert.equal(preRepair.legacyRepairCandidates.length, 1);

  const tagsWithLegacyBooking = UNIFIED_TAG_MASTER.map((m) =>
    m.name === '個別相談予約済み'
      ? { id: 'db-legacy-book', name: '個別相談予約済' }
      : { id: `db-${m.id}`, name: m.name },
  );
  const preRepairBooking = computeTagDictionarySyncStatus(tagsWithLegacyBooking);
  assert.equal(preRepairBooking.syncedMasterCount, 26);
  assert.equal(preRepairBooking.legacyRepairCandidates[0]?.masterTag.name, '個別相談予約済み');

  const tagsFull27WithCustom = [
    ...UNIFIED_TAG_MASTER.map((m) => ({ id: `db-${m.id}`, name: m.name })),
    { id: 'db-custom-1', name: '独自VIPタグ' },
  ];
  const fullStatus = computeTagDictionarySyncStatus(tagsFull27WithCustom);
  assert.equal(fullStatus.syncedMasterCount, 27);
  assert.equal(fullStatus.customTagCount, 1);
  assert.equal(fullStatus.missingMasterTags.length, 0);
}

// 7. Sales catalog summary and distinct CRM active+draft preservation
{
  const salesSummary = summarizeSalesCatalogProducts([
    ...Array.from({ length: 17 }, () => ({ status: 'active' })),
    { status: 'draft' },
  ]);
  assert.deepEqual(salesSummary, { total: 18, active: 17, draft: 1, inactive: 0 });

  const twoDistinctCrmSameName = reconcileManagedProductsWithCrm(
    [],
    [
      { id: 'crm-active-1', product_name: '共通プラン', status: 'active', initial_fee: 100000 },
      { id: 'crm-draft-2', product_name: '共通プラン', status: 'draft', initial_fee: 120000 },
    ],
    new Set(),
    new Set(),
  );
  assert.equal(twoDistinctCrmSameName.length, 2, 'Two distinct CRM rows (active + draft) must both remain linked');
  assert.equal(countProductsByStatus(twoDistinctCrmSameName).crmLinked, 2);
}

console.log('osAuditRegressionFixes.test.ts: all assertions passed');
