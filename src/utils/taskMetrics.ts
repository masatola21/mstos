import type { TaskItem } from '../types';
import { deduplicateSystemTasks, deduplicateWorkspaceTasks } from './taskDeduplication';

export interface SystemTaskSummaryLike {
  id: string;
  title?: string | null;
  description?: string | null;
  status?: string | null;
  priority?: string | null;
  due_date?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  related_record_id?: string | null;
  related_company_id?: string | null;
}

export function isActiveSystemTask(task: { status?: string | null }): boolean {
  const s = String(task?.status || '').trim().toLowerCase();
  return s !== 'done' && s !== 'completed' && s !== 'canceled';
}

export function isCompletedWorkspaceTask(task: { status?: string | null }): boolean {
  return String(task?.status || '').trim().toLowerCase() === 'completed';
}

export function summarizeTaskCounts<T extends SystemTaskSummaryLike>(input: {
  workspaceTasks: TaskItem[];
  systemTasks: T[];
}) {
  const uniqueWorkspaceTasks = deduplicateWorkspaceTasks(input.workspaceTasks || []);
  const { tasks: uniqueSystemTasks, siblingIdsByCanonicalId } = deduplicateSystemTasks(input.systemTasks || []);

  const activeWorkspaceTasks = uniqueWorkspaceTasks.filter((t) => !isCompletedWorkspaceTask(t));
  const completedWorkspaceTasks = uniqueWorkspaceTasks.filter((t) => isCompletedWorkspaceTask(t));
  const activeSystemTasks = uniqueSystemTasks.filter((t) => isActiveSystemTask(t));

  return {
    uniqueWorkspaceTasks,
    uniqueSystemTasks,
    siblingIdsByCanonicalId,
    activeWorkspaceTasks,
    completedWorkspaceTasks,
    activeSystemTasks,
    inProgressCount: activeSystemTasks.length + activeWorkspaceTasks.length,
    completedCount: completedWorkspaceTasks.length,
  };
}
