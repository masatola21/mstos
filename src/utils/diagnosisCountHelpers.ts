import type { SupabaseClient } from '@supabase/supabase-js';

export async function fetchAllDiagnosisSubmissions<T = Record<string, any>>(
  supabase: SupabaseClient,
  selectCols = '*',
): Promise<{ data: T[]; exactCount: number | null; error: any }> {
  const pageSize = 500;
  const allRows: T[] = [];
  let exactCount: number | null = null;
  let from = 0;

  while (true) {
    const res = await supabase
      .from('diagnosis_submissions')
      .select(selectCols, from === 0 ? { count: 'exact' } : undefined)
      .order('created_at', { ascending: false })
      .range(from, from + pageSize - 1);

    if (res.error) {
      return { data: allRows, exactCount, error: res.error };
    }
    if (from === 0 && typeof res.count === 'number') {
      exactCount = res.count;
    }
    const batch = (res.data || []) as T[];
    allRows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
    if (from > 5000) break;
  }

  return { data: allRows, exactCount, error: null };
}

export function summarizeDiagnosisSubmissions(
  rows: Array<{ status?: string | null }>,
  exactCount?: number | null,
): {
  total: number;
  byStatus: {
    received: number;
    reviewing: number;
    reviewed: number;
    invited: number;
    completed: number;
    archived: number;
    rejected: number;
  };
} {
  const byStatus = {
    received: 0,
    reviewing: 0,
    reviewed: 0,
    invited: 0,
    completed: 0,
    archived: 0,
    rejected: 0,
  };
  for (const r of rows || []) {
    const st = typeof r?.status === 'string' ? r.status.trim().toLowerCase() : '';
    if (st === 'received') byStatus.received += 1;
    else if (st === 'reviewing') byStatus.reviewing += 1;
    else if (st === 'reviewed') byStatus.reviewed += 1;
    else if (st === 'invited') byStatus.invited += 1;
    else if (st === 'completed') byStatus.completed += 1;
    else if (st === 'archived') byStatus.archived += 1;
    else if (st === 'rejected') byStatus.rejected += 1;
  }
  const total = typeof exactCount === 'number' && exactCount >= (rows?.length || 0) ? exactCount : (rows?.length || 0);
  return { total, byStatus };
}
