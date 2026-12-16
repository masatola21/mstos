import React, { useState } from 'react';
import { SITE } from '../data/site';

export type InquiryKind = 'care_manager' | 'recruit' | 'contact';

interface Props {
  kind: InquiryKind;
  title?: string;
  submitLabel?: string;
}

export default function InquiryForm({
  kind,
  title,
  submitLabel = '送信する',
}: Props) {
  const [name, setName] = useState('');
  const [organization, setOrganization] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'preview' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  const apiBase =
    typeof import.meta !== 'undefined' && import.meta.env?.PUBLIC_ASHISTA_API_BASE
      ? String(import.meta.env.PUBLIC_ASHISTA_API_BASE).replace(/\/$/, '')
      : '';

  const orgLabel =
    kind === 'care_manager'
      ? '事業所名・施設名（任意）'
      : kind === 'recruit'
        ? 'ご職業・属性（主婦・学生・アクティブシニア等）'
        : 'ご関係（ご本人・ご家族・その他）';

  const messagePlaceholder =
    kind === 'care_manager'
      ? 'ご依頼内容、対象エリア、ご希望の日時や報告方法（毎回／月1回、メール／FAX）などをご記入ください。'
      : kind === 'recruit'
        ? 'ご希望の働き方（週の回数・時間帯）、お住まいのエリア、簡単な自己紹介などをご記入ください。'
        : 'ご相談内容やご希望の連絡方法をご記入ください。';

  const legacyFallbackUrl =
    kind === 'care_manager'
      ? SITE.legacyForms.request
      : kind === 'recruit'
        ? SITE.legacyForms.recruit
        : SITE.legacyForms.contact;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');

    if (!name.trim() || !phone.trim() || !message.trim()) {
      setErrorMsg('お名前・お電話番号・内容は必須項目です。');
      return;
    }
    if (!agreed) {
      setErrorMsg('プライバシーポリシーへの同意をお願いいたします。');
      return;
    }

    if (!apiBase) {
      // ステップ1（HP単体試作）段階：OS側API接続前はプレビュー完了状態を表示
      setStatus('preview');
      return;
    }

    setStatus('submitting');
    try {
      const res = await fetch(`${apiBase}/api/ashista/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          name: name.trim(),
          organization: organization.trim(),
          phone: phone.trim(),
          email: email.trim(),
          message: message.trim(),
        }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      setStatus('success');
      setName('');
      setOrganization('');
      setPhone('');
      setEmail('');
      setMessage('');
    } catch {
      setStatus('error');
      setErrorMsg('送信に失敗しました。恐れ入りますがお電話（090-6807-3419）または公式LINEよりご連絡ください。');
    }
  }

  if (status === 'success') {
    return (
      <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-6 text-center space-y-3">
        <div className="text-xl font-extrabold text-emerald-800">送信を受け付けました</div>
        <p className="text-sm sm:text-base text-emerald-900">
          お問い合わせありがとうございます。内容を確認の上、担当者よりご連絡いたします。
        </p>
        <button
          type="button"
          onClick={() => setStatus('idle')}
          className="mt-2 px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800"
        >
          続けて別の内容を送信する
        </button>
      </div>
    );
  }

  if (status === 'preview') {
    return (
      <div className="rounded-2xl bg-ashista-50 border border-ashista-200 p-6 space-y-4">
        <div className="text-lg font-extrabold text-ashista-800">
          入力内容を確認しました（試作プレビュー）
        </div>
        <p className="text-sm text-warm-800 leading-relaxed">
          現在、HP単体試作フェーズのため、OS連携フォーム送信API（<code className="bg-white px-1.5 py-0.5 rounded border">/api/ashista/inquiries</code>）は次ステップで接続予定です。
          お急ぎのご相談は、お電話・公式LINE、または現行受付フォームをご利用ください。
        </p>
        <div className="flex flex-wrap gap-3">
          <a
            href={SITE.phoneHref}
            className="px-4 py-2.5 rounded-xl bg-ashista-500 text-white text-sm font-bold"
          >
            📞 {SITE.phone}
          </a>
          <a
            href={legacyFallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="px-4 py-2.5 rounded-xl bg-white border border-warm-300 text-warm-900 text-sm font-bold hover:bg-warm-100"
          >
            現行フォームを開く ↗
          </a>
          <button
            type="button"
            onClick={() => setStatus('idle')}
            className="px-4 py-2.5 rounded-xl text-sm font-bold text-ashista-700 underline"
          >
            入力画面に戻る
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {title && <h3 className="text-xl font-extrabold text-warm-900">{title}</h3>}

      {errorMsg && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm font-bold text-red-700">
          {errorMsg}
        </div>
      )}

      <div>
        <label className="block text-sm font-bold text-warm-900 mb-1.5">
          お名前 <span className="text-red-600 text-xs ml-1">必須</span>
        </label>
        <input
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="例：大垣 花子"
          className="w-full rounded-xl border border-warm-300 px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-ashista-500"
        />
      </div>

      <div>
        <label className="block text-sm font-bold text-warm-900 mb-1.5">{orgLabel}</label>
        <input
          type="text"
          value={organization}
          onChange={(e) => setOrganization(e.target.value)}
          className="w-full rounded-xl border border-warm-300 px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-ashista-500"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-bold text-warm-900 mb-1.5">
            お電話番号 <span className="text-red-600 text-xs ml-1">必須</span>
          </label>
          <input
            type="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="例：090-0000-0000"
            className="w-full rounded-xl border border-warm-300 px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-ashista-500"
          />
        </div>
        <div>
          <label className="block text-sm font-bold text-warm-900 mb-1.5">
            メールアドレス
          </label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="例：example@mstcorp.info"
            className="w-full rounded-xl border border-warm-300 px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-ashista-500"
          />
        </div>
      </div>

      <div>
        <label className="block text-sm font-bold text-warm-900 mb-1.5">
          ご相談・ご依頼内容 <span className="text-red-600 text-xs ml-1">必須</span>
        </label>
        <textarea
          rows={5}
          required
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={messagePlaceholder}
          className="w-full rounded-xl border border-warm-300 px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-ashista-500"
        />
      </div>

      <label className="flex items-start gap-2.5 text-sm text-warm-800 cursor-pointer">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          className="mt-1 w-4 h-4 rounded border-warm-300 text-ashista-600 focus:ring-ashista-500"
        />
        <span>
          <a href="/privacy/" target="_blank" className="text-ashista-700 font-bold underline">
            プライバシーポリシー
          </a>
          に同意の上、送信します。
        </span>
      </label>

      <button
        type="submit"
        disabled={status === 'submitting'}
        className="w-full py-4 px-6 rounded-2xl bg-ashista-500 hover:bg-ashista-600 disabled:opacity-60 text-white font-extrabold text-base sm:text-lg shadow-md transition-colors"
      >
        {status === 'submitting' ? '送信中...' : submitLabel}
      </button>
    </form>
  );
}
