import type { TaskItem } from '../types';

function normalizeTaskTitle(title?: string | null): string {
  return String(title || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function isClosedTaskStatus(status?: string | null): boolean {
  const s = String(status || '').trim().toLowerCase();
  return s === 'completed' || s === 'done' || s === 'canceled';
}

export function deduplicateWorkspaceTasks(tasks: TaskItem[]): TaskItem[] {
  if (!Array.isArray(tasks)) return [];
  const byId = new Map<string, TaskItem>();
  const seenOpenKeys = new Set<string>();

  for (const task of tasks) {
    if (!task || !task.id) continue;
    const existingById = byId.get(task.id);
    if (!existingById || (task.updatedAt || 0) >= (existingById.updatedAt || 0)) {
      byId.set(task.id, task);
    }
  }

  const result: TaskItem[] = [];
  for (const task of byId.values()) {
    if (!isClosedTaskStatus(task.status)) {
      const openKey = `${normalizeTaskTitle(task.title)}::${task.projectId || ''}::${task.relatedRecord?.id || ''}`;
      if (seenOpenKeys.has(openKey)) continue;
      seenOpenKeys.add(openKey);
    }
    result.push(task);
  }
  return result;
}

export function hasDuplicateOpenWorkspaceTask(
  tasks: TaskItem[],
  candidate: {
    title?: string | null;
    projectId?: string | null;
    relatedRecordId?: string | null;
    relatedRecord?: TaskItem['relatedRecord'] | null;
    knowledgeItemId?: string | null;
    artifactUrl?: string | null;
  },
  excludeTaskId?: string,
): boolean {
  const norm = normalizeTaskTitle(candidate.title);
  if (!norm) return false;
  const candRelId = candidate.relatedRecordId || candidate.relatedRecord?.id || null;
  const candRelType = candidate.relatedRecord?.type || null;

  return (tasks || []).some((t) => {
    if (!t || isClosedTaskStatus(t.status)) return false;
    if (excludeTaskId && t.id === excludeTaskId) return false;
    if (normalizeTaskTitle(t.title) !== norm) return false;
    const tRelId = t.relatedRecord?.id || null;
    if (candRelId && tRelId && candRelId !== tRelId) return false;
    if (candRelType && t.relatedRecord?.type && candRelType !== t.relatedRecord.type) return false;
    if (candidate.projectId && t.projectId && candidate.projectId !== t.projectId) return false;
    return true;
  });
}

export function findDuplicateSystemTaskMatch<
  T extends {
    id?: string;
    title?: string | null;
    description?: string | null;
    status?: string | null;
    related_record_id?: string | null;
    related_company_id?: string | null;
  },
>(
  existingTasks: T[],
  title: string,
  options?: {
    includeClosed?: boolean;
    extraMatchNeedle?: string | null;
    relatedRecordId?: string | null;
    relatedCompanyId?: string | null;
  },
): T | null {
  const norm = normalizeTaskTitle(title);
  const needle = String(options?.extraMatchNeedle || '').trim();
  if (!Array.isArray(existingTasks)) return null;

  for (const row of existingTasks) {
    if (!row) continue;
    const isClosed = isClosedTaskStatus(row.status);
    if (!options?.includeClosed && isClosed) continue;

    if (needle && String(row.description || '').includes(needle)) {
      return row;
    }
    if (!norm || normalizeTaskTitle(row.title) !== norm) continue;
    if (options?.relatedRecordId && row.related_record_id && row.related_record_id !== options.relatedRecordId) continue;
    if (options?.relatedCompanyId && row.related_company_id && row.related_company_id !== options.relatedCompanyId) continue;
    return row;
  }
  return null;
}

export function deduplicateSystemTasks<
  T extends {
    id: string;
    title?: string | null;
    status?: string | null;
    updated_at?: string | null;
    created_at?: string | null;
    related_record_id?: string | null;
    related_company_id?: string | null;
  },
>(rows: T[]): { tasks: T[]; siblingIdsByCanonicalId: Record<string, string[]> } {
  const groups = new Map<string, T[]>();
  for (const row of rows || []) {
    if (!row || !row.id) continue;
    const key = `${isClosedTaskStatus(row.status) ? 'done' : 'open'}::${normalizeTaskTitle(row.title)}::${row.related_record_id || ''}::${row.related_company_id || ''}`;
    const arr = groups.get(key) || [];
    arr.push(row);
    groups.set(key, arr);
  }

  const tasks: T[] = [];
  const siblingIdsByCanonicalId: Record<string, string[]> = {};
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) =>
      String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')),
    );
    const canonical = sorted[0];
    tasks.push(canonical);
    if (sorted.length > 1) {
      siblingIdsByCanonicalId[canonical.id] = sorted.slice(1).map((x) => x.id);
    }
  }
  return { tasks, siblingIdsByCanonicalId };
}
