import { UNIFIED_TAG_MASTER, MasterTag } from '../constants/tagMaster.js';

export interface DbContactTagLike {
  id?: string;
  name: string;
  color?: string | null;
  description?: string | null;
}

const LEGACY_TAG_NAME_ALIASES: Record<string, string> = {
  '診断レポート送付済み': '診断レポート送付済',
  '診断レポート送信済': '診断レポート送付済',
  '診断レポート送信済み': '診断レポート送付済',
  '診断受検済': '診断受検済み',
  '個別相談予約済': '個別相談予約済み',
  '相談実施済': '相談実施済み',
  '提案書提示済': '提案書提示済み',
  'web問合せ': 'Web問い合わせ',
  'ウェブ問い合わせ': 'Web問い合わせ',
  'line友達追加': 'LINE友だち追加',
  'line友だち追加': 'LINE友だち追加',
  'line友達': 'LINE友だち追加',
};

export function normalizeTagLookupName(name?: string | null): string {
  return String(name || '')
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, ' ')
    .trim()
    .toLowerCase();
}

export function findMasterTagMatch(tagName?: string | null): MasterTag | undefined {
  const raw = String(tagName || '').trim();
  if (!raw) return undefined;

  const normalized = normalizeTagLookupName(raw);
  const direct = UNIFIED_TAG_MASTER.find(
    (m) => normalizeTagLookupName(m.name) === normalized,
  );
  if (direct) return direct;

  const aliasTarget = LEGACY_TAG_NAME_ALIASES[normalized];
  if (aliasTarget) {
    return UNIFIED_TAG_MASTER.find(
      (m) => normalizeTagLookupName(m.name) === normalizeTagLookupName(aliasTarget),
    );
  }
  return undefined;
}

export interface TagDictionarySyncStatus<T extends DbContactTagLike = DbContactTagLike> {
  totalMasterCount: number;
  syncedMasterCount: number;
  customTagCount: number;
  missingMasterTags: MasterTag[];
  legacyRepairCandidates: Array<{ dbTag: T; masterTag: MasterTag }>;
}

export function computeTagDictionarySyncStatus<T extends DbContactTagLike>(
  dbTags: T[],
): TagDictionarySyncStatus<T> {
  const existingByNormalizedName = new Map<string, T>();
  for (const tag of dbTags) {
    const key = normalizeTagLookupName(tag.name);
    if (key && !existingByNormalizedName.has(key)) {
      existingByNormalizedName.set(key, tag);
    }
  }

  const missingMasterTags: MasterTag[] = [];
  let syncedMasterCount = 0;

  for (const master of UNIFIED_TAG_MASTER) {
    const key = normalizeTagLookupName(master.name);
    if (existingByNormalizedName.has(key)) {
      syncedMasterCount += 1;
    } else {
      missingMasterTags.push(master);
    }
  }

  const missingByMasterName = new Set(
    missingMasterTags.map((m) => normalizeTagLookupName(m.name)),
  );
  const legacyRepairCandidates: Array<{ dbTag: T; masterTag: MasterTag }> = [];
  let customTagCount = 0;

  for (const tag of dbTags) {
    const key = normalizeTagLookupName(tag.name);
    if (!key) continue;
    const isExactCanonical = UNIFIED_TAG_MASTER.some(
      (m) => normalizeTagLookupName(m.name) === key,
    );
    if (isExactCanonical) continue;

    const aliasMaster = findMasterTagMatch(tag.name);
    if (aliasMaster && missingByMasterName.has(normalizeTagLookupName(aliasMaster.name))) {
      legacyRepairCandidates.push({ dbTag: tag, masterTag: aliasMaster });
    } else if (!aliasMaster) {
      customTagCount += 1;
    }
  }

  return {
    totalMasterCount: UNIFIED_TAG_MASTER.length,
    syncedMasterCount,
    customTagCount,
    missingMasterTags,
    legacyRepairCandidates,
  };
}

function isMissingDescriptionColumnError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('description') ||
    msg.includes('schema cache')
  );
}

function isMissingOnConflictConstraintError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P10' ||
    msg.includes('no unique or exclusion constraint') ||
    msg.includes('on conflict')
  );
}

export async function syncMissingMasterTagsWithSupabase(
  supabase: any,
  existingTags: DbContactTagLike[],
): Promise<{ insertedCount: number; repairedCount: number }> {
  if (!supabase) return { insertedCount: 0, repairedCount: 0 };

  let repairedCount = 0;
  const initialStatus = computeTagDictionarySyncStatus(existingTags);

  // 1. Repair legacy near-duplicate names (e.g. fullwidth colons/parens or trailing "済み") when canonical is absent
  for (const { dbTag, masterTag } of initialStatus.legacyRepairCandidates) {
    if (!dbTag.id) continue;
    const updatePayload: Record<string, string> = {
      name: masterTag.name,
      color: masterTag.color,
      description: masterTag.description,
    };
    let { error } = await supabase
      .from('contact_tags')
      .update(updatePayload)
      .eq('id', dbTag.id);

    if (error && isMissingDescriptionColumnError(error)) {
      const retry = await supabase
        .from('contact_tags')
        .update({ name: masterTag.name, color: masterTag.color })
        .eq('id', dbTag.id);
      error = retry.error;
    }

    if (!error) {
      repairedCount += 1;
      dbTag.name = masterTag.name;
    }
  }

  // 2. Recompute missing tags and upsert any missing canonical master tags
  const afterRepairStatus = computeTagDictionarySyncStatus(existingTags);
  const missing = afterRepairStatus.missingMasterTags;
  if (missing.length === 0) {
    return { insertedCount: 0, repairedCount };
  }

  const fullInserts = missing.map((m) => ({
    name: m.name,
    color: m.color,
    description: m.description,
  }));

  let { error: upsertErr } = await supabase
    .from('contact_tags')
    .upsert(fullInserts, { onConflict: 'name', ignoreDuplicates: true });

  if (upsertErr && isMissingDescriptionColumnError(upsertErr)) {
    const minimalInserts = missing.map((m) => ({
      name: m.name,
      color: m.color,
    }));
    const retry = await supabase
      .from('contact_tags')
      .upsert(minimalInserts, { onConflict: 'name', ignoreDuplicates: true });
    upsertErr = retry.error;
  }

  if (!upsertErr) {
    return { insertedCount: missing.length, repairedCount };
  }

  // 3. Per-tag fallback so one conflicting row or missing unique constraint never blocks the remaining tags
  let insertedCount = 0;
  for (const m of missing) {
    let singleErr: any = null;
    if (isMissingOnConflictConstraintError(upsertErr)) {
      const insRes = await supabase
        .from('contact_tags')
        .insert({ name: m.name, color: m.color, description: m.description });
      singleErr = insRes.error;
      if (singleErr && isMissingDescriptionColumnError(singleErr)) {
        const retryIns = await supabase
          .from('contact_tags')
          .insert({ name: m.name, color: m.color });
        singleErr = retryIns.error;
      }
    } else {
      const upRes = await supabase
        .from('contact_tags')
        .upsert(
          { name: m.name, color: m.color, description: m.description },
          { onConflict: 'name', ignoreDuplicates: true },
        );
      singleErr = upRes.error;
      if (singleErr && isMissingDescriptionColumnError(singleErr)) {
        const retrySingle = await supabase
          .from('contact_tags')
          .upsert(
            { name: m.name, color: m.color },
            { onConflict: 'name', ignoreDuplicates: true },
          );
        singleErr = retrySingle.error;
      }
      if (singleErr && isMissingOnConflictConstraintError(singleErr)) {
        const insFallback = await supabase
          .from('contact_tags')
          .insert({ name: m.name, color: m.color });
        singleErr = insFallback.error;
      }
    }
    if (!singleErr || String(singleErr.code || '') === '23505') {
      insertedCount += 1;
    }
  }

  if (insertedCount === 0 && upsertErr) {
    throw upsertErr;
  }

  return { insertedCount, repairedCount };
}
