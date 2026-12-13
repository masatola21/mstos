import {
  CharacterConfig,
  UserProfile,
  ChatMessage,
  Project,
  TaskItem,
  ApprovalItem,
  ActivityLog,
  ActivityActionType,
  ModelPricingRate,
  TokenUsageRecord,
  ApiUsageData,
  KnowledgeItem,
} from '../types';
import { PRESET_CHARACTERS } from '../data/presets';
import {
  DEFAULT_KNOWLEDGE_ITEMS,
  DEFAULT_KNOWLEDGE_SEED_VERSION,
  seedMissingDefaultKnowledge,
} from '../data/defaultKnowledge';
import type { AIProviderId } from '../data/aiModels';

const STORAGE_KEYS = {
  CHARACTERS: 'myai_characters_v1',
  ACTIVE_CHAR_ID: 'myai_active_char_id_v1',
  USER_PROFILE: 'myai_user_profile_v1',
  CHAT_MESSAGES: 'myai_chat_messages_v1',
  PROJECTS: 'myai_projects_v1',
  TASKS: 'myai_tasks_v1',
  APPROVALS: 'myai_approvals_v1',
  ACTIVITY_LOGS: 'myai_activity_logs_v1',
  TOP_GOAL: 'myai_top_goal_v1',
  PRICING_RATES: 'myai_pricing_rates_v1',
  TOKEN_USAGE: 'myai_token_usage_v1',
};

export const DEFAULT_USER_PROFILE: UserProfile = {
  userName: '',
  userOccupation: '',
  userGoals: '',
  userHobbies: '',
  userValues: '',
  userNotes: '',
};

export const DEFAULT_TOP_GOAL =
  'AI社長と連携し、事業目標を確実なタスクへ分解してチームの実行力を最大化する';

// 公式公表価格目安（100万トークンあたり: 入力 ¥75, 出力 ¥300 ※$1=150円換算ベース目安）
export const DEFAULT_PRICING_RATES: ModelPricingRate[] = [
  {
    model: 'gemini-3.8-flash',
    currency: 'JPY',
    inputPricePerMillion: 75,
    outputPricePerMillion: 300,
    updatedAt: 1775000000000,
  },
];

// --- Sample Initial Data (廃止済み: 期限切れサンプル自動投入を防ぐため空配列) ---
const INITIAL_SAMPLE_PROJECTS: Project[] = [];
const INITIAL_SAMPLE_TASKS: TaskItem[] = [];
const INITIAL_SAMPLE_APPROVALS: ApprovalItem[] = [];
const INITIAL_SAMPLE_LOGS: ActivityLog[] = [];

const RETIRED_SAMPLE_PROJECT_IDS = new Set(['sample-proj-1']);
const RETIRED_SAMPLE_TASK_IDS = new Set(['sample-task-1', 'sample-task-2', 'sample-task-3', 'sample-task-4']);
const RETIRED_SAMPLE_APPROVAL_IDS = new Set(['sample-appr-1']);
const RETIRED_SAMPLE_LOG_IDS = new Set(['sample-log-1', 'sample-log-2', 'sample-log-3']);

export function sanitizeProjects(projects: Project[]): Project[] {
  if (!Array.isArray(projects)) return [];
  return projects.filter(
    (p) =>
      p &&
      !p.isSample &&
      !RETIRED_SAMPLE_PROJECT_IDS.has(p.id) &&
      !String(p.name || '').includes('【サンプル】新規Webサービスの初期MVPローンチ')
  );
}

// --- Characters Storage ---

export function hasLocalCharactersCache(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.CHARACTERS) !== null;
  } catch {
    return false;
  }
}

export function loadCharacters(): CharacterConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CHARACTERS);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        if (parsed.length === 0) {
          const ceo = PRESET_CHARACTERS.find((c) => c.id === 'preset-ceo');
          return ceo ? [ceo] : [];
        }
        if (!parsed.some((c: CharacterConfig) => c.id === 'preset-ceo')) {
          const ceo = PRESET_CHARACTERS.find((c) => c.id === 'preset-ceo');
          if (ceo) {
            return [ceo, ...parsed];
          }
        }
        return parsed;
      }
    }
  } catch (e) {
    console.error('Failed to load characters from localStorage', e);
  }
  return PRESET_CHARACTERS;
}

export function saveCharacters(characters: CharacterConfig[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.CHARACTERS, JSON.stringify(characters));
  } catch (e) {
    console.error('Failed to save characters to localStorage', e);
  }
}

export function loadActiveCharacterId(characters: CharacterConfig[]): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.ACTIVE_CHAR_ID);
    if (saved && characters.some((c) => c.id === saved)) {
      return saved;
    }
  } catch (e) {
    console.error(e);
  }
  if (characters.some((c) => c.id === 'preset-ceo')) {
    return 'preset-ceo';
  }
  return characters[0]?.id || 'preset-ceo';
}

export function saveActiveCharacterId(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_CHAR_ID, id);
  } catch (e) {
    console.error(e);
  }
}

// --- User Profile Storage ---

export function loadUserProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.USER_PROFILE);
    if (raw) {
      return { ...DEFAULT_USER_PROFILE, ...JSON.parse(raw) };
    }
  } catch (e) {
    console.error('Failed to load user profile', e);
  }
  return DEFAULT_USER_PROFILE;
}

export function saveUserProfile(profile: UserProfile): void {
  try {
    localStorage.setItem(STORAGE_KEYS.USER_PROFILE, JSON.stringify(profile));
  } catch (e) {
    console.error('Failed to save user profile', e);
  }
}

// --- Chat History Storage ---

export function loadChatHistory(charId: string): ChatMessage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CHAT_MESSAGES);
    if (raw) {
      const allHistories = JSON.parse(raw);
      if (allHistories && allHistories[charId]) {
        return allHistories[charId];
      }
    }
  } catch (e) {
    console.error('Failed to load chat history', e);
  }
  return [];
}

export function loadAllChatHistories(): Record<string, ChatMessage[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CHAT_MESSAGES);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    console.error('Failed to load all chat histories', e);
    return {};
  }
}

export function saveChatHistory(charId: string, messages: ChatMessage[]): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CHAT_MESSAGES);
    const allHistories = raw ? JSON.parse(raw) : {};
    allHistories[charId] = messages;
    localStorage.setItem(STORAGE_KEYS.CHAT_MESSAGES, JSON.stringify(allHistories));
  } catch (e) {
    console.error('Failed to save chat history', e);
  }
}

// --- Top Priority Goal Storage ---

export function loadTopGoal(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.TOP_GOAL);
    if (saved) return saved;
  } catch (e) {
    console.error(e);
  }
  return DEFAULT_TOP_GOAL;
}

export function saveTopGoal(goal: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.TOP_GOAL, goal);
  } catch (e) {
    console.error(e);
  }
}

export const SAMPLES_SEEDED_KEY = 'mst_samples_seeded_v1';

export function isSampleDataSeeded(): boolean {
  try {
    return localStorage.getItem(SAMPLES_SEEDED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markSampleDataSeeded(seeded: boolean = true): void {
  try {
    if (seeded) {
      localStorage.setItem(SAMPLES_SEEDED_KEY, 'true');
    } else {
      localStorage.removeItem(SAMPLES_SEEDED_KEY);
    }
  } catch (e) {
    console.error(e);
  }
}

/**
 * 明示的にサンプルデータを投入するユーティリティ（初期フォールバックを廃止し、明示操作でのみ投入）
 */
export function seedSampleTasksAndProjects(): {
  projects: Project[];
  tasks: TaskItem[];
  approvals: ApprovalItem[];
  activityLogs: ActivityLog[];
} {
  saveProjects(INITIAL_SAMPLE_PROJECTS);
  saveTasks(INITIAL_SAMPLE_TASKS);
  saveApprovals(INITIAL_SAMPLE_APPROVALS);
  saveActivityLogs(INITIAL_SAMPLE_LOGS);
  markSampleDataSeeded(true);
  return {
    projects: INITIAL_SAMPLE_PROJECTS,
    tasks: INITIAL_SAMPLE_TASKS,
    approvals: INITIAL_SAMPLE_APPROVALS,
    activityLogs: INITIAL_SAMPLE_LOGS,
  };
}

// --- Projects Storage ---

export function loadProjects(): Project[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PROJECTS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return sanitizeProjects(parsed);
      }
    }
  } catch (e) {
    console.error('Failed to load projects from localStorage', e);
  }
  return [];
}

export function saveProjects(projects: Project[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(sanitizeProjects(projects)));
  } catch (e) {
    console.error('Failed to save projects to localStorage', e);
  }
}

// --- Tasks Storage ---

export function extractArtifactIdFromTask(task: Partial<TaskItem>): string | null {
  if (task.sourceAutomationRecordId && String(task.sourceAutomationRecordId).trim()) {
    return String(task.sourceAutomationRecordId).trim();
  }
  const desc = String(task.description || '');
  const match = desc.match(/成果物ID[:：]\s*([A-Za-z0-9_-]+)/);
  return match?.[1] || null;
}

const TASK_STATUS_WEIGHT: Record<TaskItem['status'], number> = {
  completed: 5,
  pending_approval: 4,
  in_progress: 3,
  blocked: 2,
  waiting: 1,
};

export function deduplicateTasks(items: TaskItem[]): TaskItem[] {
  const byId = new Map<string, TaskItem>();
  for (const item of items) {
    if (!item?.id) continue;
    if (RETIRED_SAMPLE_TASK_IDS.has(item.id) || (item.projectId && RETIRED_SAMPLE_PROJECT_IDS.has(item.projectId))) {
      continue;
    }
    const prev = byId.get(item.id);
    if (!prev || (item.updatedAt || 0) >= (prev.updatedAt || 0)) {
      byId.set(item.id, item);
    }
  }
  const result: TaskItem[] = [];
  const artifactIdxMap = new Map<string, number>();

  for (const item of byId.values()) {
    const artifactId = extractArtifactIdFromTask(item);
    if (!artifactId) {
      result.push(item);
      continue;
    }
    const key = `${item.sourceAutomationId || ''}::${artifactId}`;
    const existingIdx = artifactIdxMap.get(key);
    if (existingIdx === undefined) {
      artifactIdxMap.set(key, result.length);
      result.push(item);
    } else {
      const existing = result[existingIdx];
      const existingWeight = TASK_STATUS_WEIGHT[existing.status] || 0;
      const incomingWeight = TASK_STATUS_WEIGHT[item.status] || 0;
      if (
        incomingWeight > existingWeight ||
        (incomingWeight === existingWeight && (item.updatedAt || 0) > (existing.updatedAt || 0))
      ) {
        result[existingIdx] = item;
      }
    }
  }
  return result;
}

export function deduplicateActivityLogs(logs: ActivityLog[], windowMs = 60_000): ActivityLog[] {
  const seenIds = new Set<string>();
  const kept: ActivityLog[] = [];
  for (const log of logs) {
    if (!log?.id || seenIds.has(log.id) || RETIRED_SAMPLE_LOG_IDS.has(log.id)) continue;
    seenIds.add(log.id);
    const dupRecent = kept.some(
      (k) =>
        k.actionType === log.actionType &&
        k.summary === log.summary &&
        k.actor === log.actor &&
        Math.abs((k.timestamp || 0) - (log.timestamp || 0)) <= windowMs
    );
    if (!dupRecent) {
      kept.push(log);
    }
  }
  return kept.slice(0, 100);
}

export function loadTasks(): TaskItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.TASKS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return deduplicateTasks(parsed);
      }
    }
  } catch (e) {
    console.error('Failed to load tasks from localStorage', e);
  }
  return [];
}

export function saveTasks(tasks: TaskItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.TASKS, JSON.stringify(deduplicateTasks(tasks)));
  } catch (e) {
    console.error('Failed to save tasks to localStorage', e);
  }
}

// --- Approvals Storage ---

export function loadApprovals(): ApprovalItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.APPROVALS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((a: ApprovalItem) => a && !RETIRED_SAMPLE_APPROVAL_IDS.has(a.id));
      }
    }
  } catch (e) {
    console.error('Failed to load approvals from localStorage', e);
  }
  return [];
}

export function saveApprovals(approvals: ApprovalItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.APPROVALS, JSON.stringify(approvals));
  } catch (e) {
    console.error('Failed to save approvals to localStorage', e);
  }
}

// --- Activity Logs Storage ---

export function loadActivityLogs(): ActivityLog[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ACTIVITY_LOGS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return deduplicateActivityLogs(parsed);
      }
    }
  } catch (e) {
    console.error('Failed to load activity logs from localStorage', e);
  }
  return [];
}

export function saveActivityLogs(logs: ActivityLog[]): void {
  try {
    const trimmed = deduplicateActivityLogs(logs);
    localStorage.setItem(STORAGE_KEYS.ACTIVITY_LOGS, JSON.stringify(trimmed));
  } catch (e) {
    console.error('Failed to save activity logs to localStorage', e);
  }
}

export function recordActivityLog(
  actionType: ActivityActionType,
  summary: string,
  actor: string = '人間',
  details?: string
): ActivityLog {
  const now = Date.now();
  const currentLogs = loadActivityLogs();
  const recentDuplicate = currentLogs.find(
    (log) =>
      log.actionType === actionType &&
      log.summary === summary &&
      log.actor === actor &&
      Math.abs(now - (log.timestamp || 0)) <= 60_000
  );
  if (recentDuplicate) {
    return recentDuplicate;
  }

  const newLog: ActivityLog = {
    id: `log-${now}-${Math.random().toString(36).substring(2, 7)}`,
    timestamp: now,
    actionType,
    summary,
    details,
    actor,
  };
  const updatedLogs = deduplicateActivityLogs([newLog, ...currentLogs]);
  saveActivityLogs(updatedLogs);
  return newLog;
}

// --- Model Pricing Rates Storage ---

export function loadPricingRates(): ModelPricingRate[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PRICING_RATES);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.error('Failed to load pricing rates from localStorage', e);
  }
  return DEFAULT_PRICING_RATES;
}

export function savePricingRates(rates: ModelPricingRate[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.PRICING_RATES, JSON.stringify(rates));
  } catch (e) {
    console.error('Failed to save pricing rates to localStorage', e);
  }
}

// --- Token Usage Records Storage ---

export function loadTokenUsageRecords(): TokenUsageRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.TOKEN_USAGE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (e) {
    console.error('Failed to load token usage records from localStorage', e);
  }
  return [];
}

export function saveTokenUsageRecords(records: TokenUsageRecord[]): void {
  try {
    // Keep last 300 records to prevent LocalStorage bloat
    const trimmed = records.slice(0, 300);
    localStorage.setItem(STORAGE_KEYS.TOKEN_USAGE, JSON.stringify(trimmed));
  } catch (e) {
    console.error('Failed to save token usage records to localStorage', e);
  }
}

// 呼び出し単位で使用量を記録する
export function recordTokenUsage(params: {
  endpoint: 'chat' | 'generate-character' | 'extract-memory' | 'refine-prompt';
  endpointName: string;
  model?: string;
  provider?: AIProviderId;
  fallbackFrom?: string;
  usage: ApiUsageData;
}): TokenUsageRecord {
  const modelName = params.model || 'gemini-3.8-flash';
  const pricingRates = loadPricingRates();
  // 単価はモデル名が一致するものだけを使う。別モデルの単価で料金目安を出さない（未設定なら null）。
  const activeRate = pricingRates.find((r) => r.model === modelName);

  let estimatedCost: number | null = null;
  let rateSnapshot: TokenUsageRecord['rateSnapshot'] = undefined;

  if (activeRate) {
    rateSnapshot = {
      currency: activeRate.currency,
      inputPricePerMillion: activeRate.inputPricePerMillion,
      outputPricePerMillion: activeRate.outputPricePerMillion,
      rateUpdatedAt: activeRate.updatedAt,
    };

    // 単価が設定されており、かつ使用量が取得できている場合のみ料金目安を計算
    if (
      params.usage.status === 'acquired' &&
      activeRate.inputPricePerMillion !== null &&
      activeRate.outputPricePerMillion !== null
    ) {
      const promptTokens = params.usage.promptTokens ?? 0;
      const candidatesTokens = params.usage.candidatesTokens ?? 0;
      const inputCost = (promptTokens / 1_000_000) * activeRate.inputPricePerMillion;
      const outputCost = (candidatesTokens / 1_000_000) * activeRate.outputPricePerMillion;
      estimatedCost = inputCost + outputCost;
    }
  }

  const newRecord: TokenUsageRecord = {
    id: `usage-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    timestamp: Date.now(),
    endpoint: params.endpoint,
    endpointName: params.endpointName,
    model: modelName,
    provider: params.provider,
    fallbackFrom: params.fallbackFrom,
    status: params.usage.status,
    promptTokens: params.usage.promptTokens,
    candidatesTokens: params.usage.candidatesTokens,
    totalTokens: params.usage.totalTokens,
    rateSnapshot,
    estimatedCost,
  };

  const currentRecords = loadTokenUsageRecords();
  const updatedRecords = [newRecord, ...currentRecords];
  saveTokenUsageRecords(updatedRecords);

  return newRecord;
}

// 今月のトークン数・料金目安の集計ヘルパー
export function getMonthlyTokenSummary(records: TokenUsageRecord[], targetDate: Date = new Date()) {
  const currentYear = targetDate.getFullYear();
  const currentMonth = targetDate.getMonth();

  const monthlyRecords = records.filter((r) => {
    const d = new Date(r.timestamp);
    return d.getFullYear() === currentYear && d.getMonth() === currentMonth;
  });

  let totalPromptTokens = 0;
  let totalCandidatesTokens = 0;
  let totalTokens = 0;
  let totalEstimatedCost = 0;
  let acquiredCallCount = 0;
  let unacquiredCallCount = 0;
  let hasValidPricing = false;
  let currency: 'JPY' | 'USD' = 'JPY';

  for (const r of monthlyRecords) {
    if (r.status === 'acquired') {
      acquiredCallCount++;
      totalPromptTokens += r.promptTokens ?? 0;
      totalCandidatesTokens += r.candidatesTokens ?? 0;
      totalTokens += r.totalTokens ?? 0;

      if (r.estimatedCost !== null && r.estimatedCost !== undefined) {
        totalEstimatedCost += r.estimatedCost;
        hasValidPricing = true;
        if (r.rateSnapshot?.currency) {
          currency = r.rateSnapshot.currency;
        }
      }
    } else {
      unacquiredCallCount++;
    }
  }

  return {
    year: currentYear,
    month: currentMonth + 1,
    totalPromptTokens,
    totalCandidatesTokens,
    totalTokens,
    totalEstimatedCost: hasValidPricing ? totalEstimatedCost : null,
    currency,
    acquiredCallCount,
    unacquiredCallCount,
    unacquiredCount: unacquiredCallCount,
    totalCalls: monthlyRecords.length,
    monthlyRecords,
  };
}

// --- Export All Data (Full Backup & Backward Compatible) ---

export function exportAllData(): string {
  const data = {
    version: '2.2',
    exportedAt: new Date().toISOString(),
    topGoal: loadTopGoal(),
    projects: loadProjects(),
    tasks: loadTasks(),
    approvals: loadApprovals(),
    activityLogs: loadActivityLogs(),
    pricingRates: loadPricingRates(),
    tokenUsage: loadTokenUsageRecords(),
    knowledgeItems: loadKnowledgeItems(),
    workModeHistories: loadAllChatHistories(),
    characters: loadCharacters(),
    userProfile: loadUserProfile(),
  };
  return JSON.stringify(data, null, 2);
}


// --- Knowledge Library Storage ---
const KNOWLEDGE_LIBRARY_KEY = 'mst_knowledge_library_v1';
const DEFAULT_KNOWLEDGE_SEED_KEY = 'mst_default_knowledge_seed_v1';

export function hasLocalKnowledgeCache(): boolean {
  try {
    return localStorage.getItem(KNOWLEDGE_LIBRARY_KEY) !== null;
  } catch {
    return false;
  }
}

export function hasSeededDefaultKnowledge(): boolean {
  try {
    return localStorage.getItem(DEFAULT_KNOWLEDGE_SEED_KEY) === DEFAULT_KNOWLEDGE_SEED_VERSION;
  } catch {
    return false;
  }
}

export function markDefaultKnowledgeSeeded(): void {
  try {
    localStorage.setItem(DEFAULT_KNOWLEDGE_SEED_KEY, DEFAULT_KNOWLEDGE_SEED_VERSION);
  } catch (e) {
    console.error('Failed to mark default knowledge seeded', e);
  }
}

function cloneDefaultKnowledge(): KnowledgeItem[] {
  return DEFAULT_KNOWLEDGE_ITEMS.map((item) => ({
    ...item,
    tags: [...item.tags],
    knowledgeAccess: item.knowledgeAccess ? { ...item.knowledgeAccess, roleIds: [...(item.knowledgeAccess.roleIds || [])] } : undefined,
  }));
}

export function loadKnowledgeItems(): KnowledgeItem[] {
  try {
    const raw = localStorage.getItem(KNOWLEDGE_LIBRARY_KEY);
    if (raw === null) {
      return cloneDefaultKnowledge();
    }
    const parsed = JSON.parse(raw);
    const list: KnowledgeItem[] = Array.isArray(parsed) ? parsed : [];
    if (!hasSeededDefaultKnowledge()) {
      const seeded = seedMissingDefaultKnowledge(list);
      markDefaultKnowledgeSeeded();
      if (seeded.length !== list.length) {
        saveKnowledgeItems(seeded);
      }
      return seeded;
    }
    return list;
  } catch (e) {
    console.error('Failed to load knowledge items', e);
    return [];
  }
}

export function saveKnowledgeItems(items: KnowledgeItem[]): void {
  try {
    localStorage.setItem(KNOWLEDGE_LIBRARY_KEY, JSON.stringify(items));
    markDefaultKnowledgeSeeded();
  } catch (e) {
    console.error('Failed to save knowledge items', e);
  }
}
