import { getSupabase } from '../lib/supabaseClient';
import type { OutboundEmailAttachmentMeta } from '../utils/outboundEmailAttachments';

export async function insertOutboxRowsWithAttachmentFallback(
  rows: Array<Record<string, any>>,
  attachments: OutboundEmailAttachmentMeta[] = [],
  selectColumns = 'id,channel',
): Promise<{ data: any[] | null; error: any }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { data: null, error: new Error('Supabaseに接続されていません。') };
  }

  const enrichedRows =
    attachments.length > 0
      ? rows.map((row) =>
          row.channel === 'email'
            ? { ...row, email_attachments: attachments }
            : row,
        )
      : rows;

  const firstRes = await supabase
    .from('communication_outbox')
    .insert(enrichedRows)
    .select(selectColumns);

  if (!firstRes.error) {
    return { data: firstRes.data, error: null };
  }

  const msg = String(firstRes.error.message || '').toLowerCase();
  const code = String((firstRes.error as any).code || '').toUpperCase();
  if (
    attachments.length > 0 &&
    (code === 'PGRST204' || msg.includes('email_attachments') || msg.includes('column'))
  ) {
    const strippedRows = rows.map(({ email_attachments: _ignored, ...rest }) => rest);
    const retryRes = await supabase
      .from('communication_outbox')
      .insert(strippedRows)
      .select(selectColumns);
    return { data: retryRes.data, error: retryRes.error };
  }

  return { data: null, error: firstRes.error };
}
