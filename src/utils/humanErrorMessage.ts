export interface FormattedHumanError {
  summary: string;
  technicalDetail?: string;
}

function extractRawErrorText(rawError: unknown): string {
  if (!rawError) return '';
  if (typeof rawError === 'string') return rawError.trim();
  if (rawError instanceof Error) {
    const code = (rawError as Error & { code?: string; details?: string }).code;
    const details = (rawError as Error & { details?: string }).details;
    return [code ? `[${code}]` : '', rawError.message, details || ''].filter(Boolean).join(' ').trim();
  }
  if (typeof rawError === 'object') {
    const obj = rawError as Record<string, unknown>;
    const code = typeof obj.code === 'string' ? `[${obj.code}]` : '';
    const msg = typeof obj.message === 'string' ? obj.message : typeof obj.error === 'string' ? obj.error : '';
    const details = typeof obj.details === 'string' ? obj.details : '';
    const joined = [code, msg, details].filter(Boolean).join(' ').trim();
    if (joined) return joined;
    try {
      return JSON.stringify(rawError);
    } catch {
      return String(rawError);
    }
  }
  return String(rawError).trim();
}

/**
 * 技術的なエラー文字列を人がすぐ理解できる日本語に変換し、
 * 生のエラーメッセージは折りたたみ可能な技術詳細へ分離する。
 */
export function formatHumanError(
  rawError: unknown,
  fallbackSummary = 'データの読み込みまたは保存中に問題が起きました。少し待ってからもう一度お試しください。',
): FormattedHumanError {
  const raw = extractRawErrorText(rawError);
  if (!raw) {
    return { summary: fallbackSummary };
  }

  let summary = fallbackSummary;

  if (/他の端末|conflict|409/i.test(raw)) {
    summary = '他の端末やタブでデータが更新されたため、保存を一時停止しました。最新データを読み込んでからやり直してください。';
  } else if (/42P01|relation .* does not exist|Could not find the table/i.test(raw)) {
    summary = '必要なデータ保存テーブルがまだ準備されていません。管理画面の接続設定・初期セットアップをご確認ください。';
  } else if (/42501|permission denied|row-level security|RLS/i.test(raw)) {
    summary = 'アクセス権限が不足しているため処理できませんでした。ログイン状態またはセキュリティ設定をご確認ください。';
  } else if (/42703|column .* does not exist|schema cache/i.test(raw)) {
    summary = 'データの項目定義が最新と一致していません。画面を再読み込みするか、接続設定をご確認ください。';
  } else if (/23505|duplicate key|unique constraint/i.test(raw)) {
    summary = '同じ内容のデータがすでに登録されています。重複がないかご確認ください。';
  } else if (/Failed to fetch|NetworkError|network|ECONNREFUSED|timeout|ETIMEDOUT|Load failed/i.test(raw)) {
    summary = '通信が一時的に不安定か、サーバーに接続できません。インターネット接続をご確認のうえ再試行してください。';
  } else if (/401|JWT|session|not authenticated|ログイン/i.test(raw)) {
    summary = 'ログインの有効期限が切れています。再ログインしてからもう一度お試しください。';
  } else if (/403|Forbidden/i.test(raw)) {
    summary = 'この操作を実行する権限がありません。アカウント設定をご確認ください。';
  } else if (/429|rate limit|quota/i.test(raw)) {
    summary = '利用上限またはアクセス集中により一時的に制限されています。少し時間を置いてから再度お試しください。';
  } else if (/500|502|503|504|Internal Server Error/i.test(raw)) {
    summary = 'サーバー側で一時的なエラーが発生しました。少し待ってから再試行してください。';
  } else if (/設定されていません|未設定|APIキー/i.test(raw)) {
    summary = '外部サービスやAIの接続設定が不足しています。管理画面の設定をご確認ください。';
  }

  return {
    summary,
    technicalDetail: raw,
  };
}

export function formatLastSuccessTimestamp(timestamp: number | null | undefined): string {
  if (!timestamp || !Number.isFinite(timestamp)) return '未確認';
  return new Date(timestamp).toLocaleString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
