import type { SupabaseClient } from '@supabase/supabase-js';
import type { DiagnosisStatus } from '../types/database';

export interface DiagnosisSubmissionSummary {
  total: number;
  byStatus: Record<DiagnosisStatus, number>;
}

export async function fetchAllDiagnosisSubmissions<T = any>(
  supabase: SupabaseClient,
  selectColumns = '*',
  pageSize = 1000,
  maxRows = 5000,
): Promise<{ data: T[]; exactCount: number | null; error: any | null }> {
  const allRows: T[] = [];
  let exactCount: number | null = null;
  let offset = 0;

  while (offset < maxRows) {
    const end = Math.min(offset + pageSize - 1, maxRows - 1);
    const { data, count, error } = await supabase
      .from('diagnosis_submissions')
      .select(selectColumns, offset === 0 ? { count: 'exact' } : undefined)
      .order('submitted_at', { ascending: false })
      .range(offset, end);

    if (error) {
      return { data: allRows, exactCount, error };
    }

    if (offset === 0 && typeof count === 'number') {
      exactCount = count;
    }

    const batch = (data || []) as T[];
    allRows.push(...batch);

    if (batch.length < pageSize) {
      break;
    }
    offset += pageSize;
  }

  return {
    data: allRows,
    exactCount: exactCount ?? allRows.length,
    error: null,
  };
}

export function summarizeDiagnosisSubmissions(
  rows: Array<{ status?: string | null }>,
  exactTotalOverride?: number | null,
): DiagnosisSubmissionSummary {
  const byStatus: Record<DiagnosisStatus, number> = {
    received: 0,
    completed: 0,
    generating: 0,
    reported: 0,
  };

  for (const row of rows) {
    const raw = String(row.status || '').toLowerCase();
    if (raw === 'received') {
      byStatus.received += 1;
    } else if (raw === 'reviewing' || raw === 'generating') {
      byStatus.generating += 1;
    } else if (raw === 'completed') {
      byStatus.completed += 1;
    } else if (raw === 'rejected' || raw === 'reported') {
      byStatus.reported += 1;
    }
  }

  return {
    total: typeof exactTotalOverride === 'number' && exactTotalOverride >= rows.length ? exactTotalOverride : rows.length,
    byStatus,
  };
}
