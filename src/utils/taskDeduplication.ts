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

export function getWorkspaceTaskArtifactKeys(
  task: Pick<TaskItem, 'knowledgeItemId' | 'artifactUrl'>,
): string[] {
  const keys: string[] = [];
  const knowledgeId = String(task.knowledgeItemId || '').trim();
  if (knowledgeId) keys.push(`knowledge:${knowledgeId}`);
  const artifactUrl = String(task.artifactUrl || '').trim();
  if (artifactUrl) keys.push(`url:${artifactUrl}`);
  return keys;
}

export function getWorkspaceTaskArtifactKey(
  task: Pick<TaskItem, 'knowledgeItemId' | 'artifactUrl'>,
): string {
  return getWorkspaceTaskArtifactKeys(task)[0] || '';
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
  candidate: Pick<TaskItem, 'title' | 'projectId' | 'relatedRecord' | 'knowledgeItemId' | 'artifactUrl'>,
  ignoreTaskId?: string,
): boolean {
  const normTitle = normalizeTaskTitle(candidate.title);
  if (!normTitle) return false;
  const targetKey = buildWorkspaceTaskDedupKey(candidate);
  const targetArtifactKeys = getWorkspaceTaskArtifactKeys(candidate);
  return tasks.some((t) => {
    if (ignoreTaskId && t.id === ignoreTaskId) return false;
    if (t.status === 'completed') return false;
    if (buildWorkspaceTaskDedupKey(t) === targetKey) return true;
    if (targetArtifactKeys.length > 0 && normalizeTaskTitle(t.title) === normTitle) {
      const existingArtifactKeys = getWorkspaceTaskArtifactKeys(t);
      return targetArtifactKeys.some((k) => existingArtifactKeys.includes(k));
    }
    return false;
  });
}

function scoreWorkspaceTaskRichness(task: TaskItem): number {
  let score = 0;
  if (task.attachments && task.attachments.length > 0) score += 40;
  if (task.resultNotes && task.resultNotes.trim()) score += 30;
  if (task.draftArtifact?.content?.trim()) score += 25;
  if (task.knowledgeItemId) score += 20;
  if (task.status === 'pending_approval') score += 20;
  if (task.status === 'in_progress') score += 15;
  if (task.sourceAutomationId) score += 10;
  if (task.description && task.description.trim()) score += 5;
  return score;
}

function pickPreferredWorkspaceTask(existing: TaskItem, incoming: TaskItem): TaskItem {
  const existingOpen = existing.status !== 'completed';
  const incomingOpen = incoming.status !== 'completed';

  let primary = existing;
  let secondary = incoming;

  if (incomingOpen && !existingOpen) {
    primary = incoming;
    secondary = existing;
  } else if (existingOpen === incomingOpen) {
    const incomingScore = scoreWorkspaceTaskRichness(incoming);
    const existingScore = scoreWorkspaceTaskRichness(existing);
    const incomingUpdated = parseTimestamp(incoming.updatedAt || incoming.completedAt || incoming.createdAt);
    const existingUpdated = parseTimestamp(existing.updatedAt || existing.completedAt || existing.createdAt);
    if (incomingScore > existingScore || (incomingScore === existingScore && incomingUpdated > existingUpdated)) {
      primary = incoming;
      secondary = existing;
    }
  }

  return {
    ...secondary,
    ...primary,
    relatedRecord: primary.relatedRecord?.id ? primary.relatedRecord : (secondary.relatedRecord || primary.relatedRecord),
    knowledgeItemId: primary.knowledgeItemId || secondary.knowledgeItemId,
    artifactUrl: primary.artifactUrl?.trim() ? primary.artifactUrl : secondary.artifactUrl,
    draftArtifact: primary.draftArtifact?.content ? primary.draftArtifact : secondary.draftArtifact,
    attachments: primary.attachments?.length ? primary.attachments : secondary.attachments,
    resultNotes: primary.resultNotes?.trim() ? primary.resultNotes : secondary.resultNotes,
    description: primary.description?.trim() ? primary.description : secondary.description,
    completionCriteria: primary.completionCriteria?.trim() ? primary.completionCriteria : secondary.completionCriteria,
    sourceAutomationId: primary.sourceAutomationId || secondary.sourceAutomationId,
    sourceAutomationRecordId: primary.sourceAutomationRecordId || secondary.sourceAutomationRecordId,
  };
}

export function deduplicateWorkspaceTasks(tasks: TaskItem[]): TaskItem[] {
  const seenIds = new Set<string>();
  const canonicalList: TaskItem[] = [];
  const indexByDedupKey = new Map<string, number>();
  const indexByArtifactKey = new Map<string, number>();

  for (const task of tasks) {
    if (!task || !task.id || seenIds.has(task.id)) continue;
    seenIds.add(task.id);

    const normTitle = normalizeTaskTitle(task.title);
    const dedupKey = normTitle ? buildWorkspaceTaskDedupKey(task) : `id:${task.id}`;
    const artifactLookupKeys = normTitle
      ? getWorkspaceTaskArtifactKeys(task).map((k) => `${normTitle}@@${k}`)
      : [];

    let matchedIdx = indexByDedupKey.get(dedupKey);
    if (matchedIdx === undefined) {
      for (const lookupKey of artifactLookupKeys) {
        const hit = indexByArtifactKey.get(lookupKey);
        if (hit !== undefined) {
          matchedIdx = hit;
          break;
        }
      }
    }

    if (matchedIdx !== undefined) {
      const merged = pickPreferredWorkspaceTask(canonicalList[matchedIdx], task);
      canonicalList[matchedIdx] = merged;
      indexByDedupKey.set(dedupKey, matchedIdx);
      const mergedNormTitle = normalizeTaskTitle(merged.title);
      const mergedDedupKey = mergedNormTitle
        ? buildWorkspaceTaskDedupKey(merged)
        : `id:${merged.id}`;
      indexByDedupKey.set(mergedDedupKey, matchedIdx);
      for (const lookupKey of artifactLookupKeys) {
        indexByArtifactKey.set(lookupKey, matchedIdx);
      }
      if (mergedNormTitle) {
        for (const k of getWorkspaceTaskArtifactKeys(merged)) {
          indexByArtifactKey.set(`${mergedNormTitle}@@${k}`, matchedIdx);
        }
      }
      continue;
    }

    const nextIdx = canonicalList.length;
    canonicalList.push(task);
    indexByDedupKey.set(dedupKey, nextIdx);
    for (const lookupKey of artifactLookupKeys) {
      indexByArtifactKey.set(lookupKey, nextIdx);
    }
  }

  return canonicalList;
}
