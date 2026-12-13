import type { SupabaseClient } from '@supabase/supabase-js';
import { UNIFIED_TAG_MASTER } from '../constants/tagMaster';

export interface LineTagLike {
  id: string;
  name: string;
  color?: string | null;
  category?: string | null;
}

export function normalizeTagLookupName(name?: string | null): string {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function findMasterTagMatch(name?: string | null) {
  const norm = normalizeTagLookupName(name);
  if (!norm) return undefined;
  return UNIFIED_TAG_MASTER.find((m) => normalizeTagLookupName(m.name) === norm);
}

export function computeTagDictionarySyncStatus(existingTags: LineTagLike[]) {
  const existingNames = new Map<string, LineTagLike>();
  for (const tag of existingTags || []) {
    const key = normalizeTagLookupName(tag?.name);
    if (key) existingNames.set(key, tag);
  }

  const missingMasterTags = UNIFIED_TAG_MASTER.filter((m) => !existingNames.has(normalizeTagLookupName(m.name)));
  const legacyRepairCandidates: LineTagLike[] = [];
  let customTagCount = 0;

  for (const tag of existingTags || []) {
    const master = findMasterTagMatch(tag.name);
    if (master) {
      if (master.color && tag.color !== master.color) {
        legacyRepairCandidates.push(tag);
      }
    } else {
      customTagCount += 1;
    }
  }

  const syncedMasterCount = UNIFIED_TAG_MASTER.length - missingMasterTags.length;

  return {
    totalMaster: UNIFIED_TAG_MASTER.length,
    syncedCount: syncedMasterCount,
    syncedMasterCount,
    customTagCount,
    missingMasterTags,
    legacyRepairCandidates,
  };
}

export async function syncMissingMasterTagsWithSupabase(
  supabase: SupabaseClient,
  existingTags: LineTagLike[],
): Promise<{ insertedCount: number; repairedCount: number }> {
  const status = computeTagDictionarySyncStatus(existingTags);
  let insertedCount = 0;
  let repairedCount = 0;

  if (status.missingMasterTags.length > 0) {
    const { data: auth } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
    const ownerId = auth?.user?.id || null;
    const rows = status.missingMasterTags.map((t) => ({
      name: t.name,
      color: t.color || '#7c3aed',
      ...(ownerId ? { owner_id: ownerId } : {}),
    }));
    const { error } = await supabase.from('contact_tags').insert(rows);
    if (!error) insertedCount = rows.length;
  }

  for (const cand of status.legacyRepairCandidates) {
    const master = findMasterTagMatch(cand.name);
    if (!master?.color) continue;
    const { error } = await supabase.from('contact_tags').update({ color: master.color }).eq('id', cand.id);
    if (!error) repairedCount += 1;
  }

  return { insertedCount, repairedCount };
}
