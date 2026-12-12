import type { TaskItem } from '../types.js';

export function normalizeTaskTitle(title?: string | null): string {
  return String(title || '')
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, ' ')
    .trim()
    .toLowerCase();
}

export function isOpenSystemTaskStatus(status?: string | null): boolean {
  const s = String(status || '').trim().toLowerCase();
  return s !== 'done' && s !== 'completed';
}

const SYSTEM_PRIORITY_RANK: Record<string, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

function parseTimestamp(value?: string | number | null): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (!value) return 0;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? ms : 0;
}

export interface SystemTaskLike {
  id: string;
  title?: string | null;
  description?: string | null;
  status?: string | null;
  priority?: string | null;
  due_date?: string | null;
  created_at?: string | null;
}

export function findDuplicateSystemTaskMatch<T extends SystemTaskLike>(
  existingTasks: T[],
  title: string,
  opts?: { includeClosed?: boolean; extraMatchNeedle?: string | null },
): T | undefined {
  const normTarget = normalizeTaskTitle(title);
  const needle = String(opts?.extraMatchNeedle || '').trim().toLowerCase();
  return existingTasks.find((task) => {
    if (!opts?.includeClosed && !isOpenSystemTaskStatus(task.status)) {
      return false;
    }
    const normExisting = normalizeTaskTitle(task.title);
    if (normTarget && normExisting === normTarget) {
      return true;
    }
    if (needle) {
      const titleLower = String(task.title || '').toLowerCase();
      const descLower = String(task.description || '').toLowerCase();
      if (titleLower.includes(needle) || descLower.includes(needle)) {
        return true;
      }
    }
    return false;
  });
}

export function deduplicateSystemTasks<T extends SystemTaskLike>(tasks: T[]): {
  tasks: T[];
  siblingIdsByCanonicalId: Record<string, string[]>;
} {
  const groups = new Map<string, T[]>();

  for (const task of tasks) {
    if (!task || !task.id) continue;
    const normTitle = normalizeTaskTitle(task.title);
    const openKey = isOpenSystemTaskStatus(task.status) ? 'open' : 'closed';
    const key = normTitle ? `${openKey}:${normTitle}` : `id:${task.id}`;
    const list = groups.get(key);
    if (list) list.push(task);
    else groups.set(key, [task]);
  }

  const result: T[] = [];
  const siblingIdsByCanonicalId: Record<string, string[]> = {};

  for (const group of groups.values()) {
    if (group.length === 1) {
      result.push(group[0]);
      continue;
    }

    const sorted = [...group].sort((a, b) => {
      const rankDiff =
        (SYSTEM_PRIORITY_RANK[String(b.priority || '').toLowerCase()] || 0) -
        (SYSTEM_PRIORITY_RANK[String(a.priority || '').toLowerCase()] || 0);
      if (rankDiff !== 0) return rankDiff;
      return parseTimestamp(b.created_at) - parseTimestamp(a.created_at);
    });

    const canonical = sorted[0];
    result.push(canonical);
    siblingIdsByCanonicalId[canonical.id] = sorted.slice(1).map((item) => item.id);
  }

  result.sort((a, b) => parseTimestamp(b.created_at) - parseTimestamp(a.created_at));

  return { tasks: result, siblingIdsByCanonicalId };
}

export function buildWorkspaceTaskDedupKey(
  task: Pick<TaskItem, 'title' | 'projectId' | 'relatedRecord'>,
): string {
  const normTitle = normalizeTaskTitle(task.title);
  const proj = String(task.projectId || '').trim();
  const rel = task.relatedRecord?.id
    ? `${task.relatedRecord.type || ''}:${String(task.relatedRecord.id).trim()}`
    : '';
  return `${normTitle}||${proj}||${rel}`;
}

export function hasDuplicateOpenWorkspaceTask(
  tasks: TaskItem[],
  candidate: Pick<TaskItem, 'title' | 'projectId' | 'relatedRecord'>,
  ignoreTaskId?: string,
): boolean {
  const normTitle = normalizeTaskTitle(candidate.title);
  if (!normTitle) return false;
  const targetKey = buildWorkspaceTaskDedupKey(candidate);
  return tasks.some((t) => {
    if (ignoreTaskId && t.id === ignoreTaskId) return false;
    if (t.status === 'completed') return false;
    return buildWorkspaceTaskDedupKey(t) === targetKey;
  });
}

function scoreWorkspaceTaskRichness(task: TaskItem): number {
  let score = 0;
  if (task.attachments && task.attachments.length > 0) score += 40;
  if (task.resultNotes && task.resultNotes.trim()) score += 30;
  if (task.status === 'pending_approval') score += 20;
  if (task.status === 'in_progress') score += 15;
  if (task.sourceAutomationId) score += 10;
  if (task.description && task.description.trim()) score += 5;
  return score;
}

export function deduplicateWorkspaceTasks(tasks: TaskItem[]): TaskItem[] {
  const byId = new Set<string>();
  const openGroups = new Map<string, TaskItem>();
  const completedGroups = new Map<string, TaskItem>();
  const orderedKeys: Array<{ kind: 'open' | 'completed'; key: string }> = [];

  for (const task of tasks) {
    if (!task || !task.id || byId.has(task.id)) continue;
    byId.add(task.id);

    const normTitle = normalizeTaskTitle(task.title);
    const dedupKey = normTitle ? buildWorkspaceTaskDedupKey(task) : `id:${task.id}`;

    if (task.status === 'completed') {
      // Preserve distinct completed occurrences while collapsing accidental double-inserts within 60s
      const minuteBucket = Math.floor(parseTimestamp(task.completedAt || task.createdAt) / 60_000);
      const completedKey = `${dedupKey}@@${minuteBucket}`;
      if (!completedGroups.has(completedKey)) {
        completedGroups.set(completedKey, task);
        orderedKeys.push({ kind: 'completed', key: completedKey });
      }
      continue;
    }

    const existing = openGroups.get(dedupKey);
    if (!existing) {
      openGroups.set(dedupKey, task);
      orderedKeys.push({ kind: 'open', key: dedupKey });
    } else {
      const incomingScore = scoreWorkspaceTaskRichness(task);
      const existingScore = scoreWorkspaceTaskRichness(existing);
      const incomingUpdated = parseTimestamp(task.updatedAt || task.createdAt);
      const existingUpdated = parseTimestamp(existing.updatedAt || existing.createdAt);
      if (incomingScore > existingScore || (incomingScore === existingScore && incomingUpdated > existingUpdated)) {
        openGroups.set(dedupKey, {
          ...existing,
          ...task,
          attachments: task.attachments?.length ? task.attachments : existing.attachments,
          resultNotes: task.resultNotes?.trim() ? task.resultNotes : existing.resultNotes,
        });
      }
    }
  }

  return orderedKeys
    .map((entry) =>
      entry.kind === 'open' ? openGroups.get(entry.key) : completedGroups.get(entry.key),
    )
    .filter((t): t is TaskItem => Boolean(t));
}
