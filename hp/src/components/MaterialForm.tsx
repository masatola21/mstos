import React, { useState, useEffect, useRef } from 'react';
import { submitIntakeToCRM, resolveApiEndpoint, OFFICIAL_TIMEREX_BOOKING_URL } from '../lib/supabase';

interface MaterialItem {
  key: string;
  label: string;
  description: string;
  highlights?: string[];
  url: string;
  category?: string;
  sort_order?: number;
}

const FALLBACK_MATERIALS: MaterialItem[] = [
  {
    key: 'management-guide',
    label: '① 経営改善実務ガイドブック（要点解説スライド）',
    description: '全業種の中小企業向けに、属人化と手作業を減らして利益を残す仕組み化の進め方を解説。',
    highlights: [
      '属人化・二重入力をなくす業務整理の進め方',
      '案件別の粗利・採算を見える化する管理の型',
      '自社に合わせて1箇所ずつ定着させるDX・AI活用順',
    ],
    url: '/materials/mst-management-guide.pdf',
    category: '経営実務・仕組み化',
  },
  {
    key: 'care-package-overview',
    label: '② 介護保険外サービス開業パッケージ資料',
    description: '直営「アシスタ大垣」で実運用している事業設計・集客基盤・業務システム一式の全体像を公開。',
    highlights: [
      '地域需要に合う自費メニュー・価格帯・収益モデル',
      '紹介頼みから抜け出すWeb・公式LINE集客導線',
      '予約・記録・請求まで連動する業務システムと伴走体制',
    ],
    url: '/materials/care-package-proposal.pdf',
    category: '開業パッケージ',
  },
];

export default function MaterialForm() {
  const [availableMaterials, setAvailableMaterials] = useState<MaterialItem[]>(FALLBACK_MATERIALS);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [formData, setFormData] = useState({
    company_name: '',
    name: '',
    email: '',
    phone: '',
    hear_about: '',
  });

  const [source, setSource] = useState('corporate_website');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [bookingUrl, setBookingUrl] = useState('');
  const [downloadUrls, setDownloadUrls] = useState<Array<{ key?: string; label: string; url: string }>>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const resultRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!submitted || typeof window === 'undefined') return;
    const id = requestAnimationFrame(() => {
      const el = resultRef.current;
      if (el) {
        const docTop = el.getBoundingClientRect().top + window.scrollY;
        const targetTop = docTop > 420 ? Math.max(0, docTop - 96) : 0;
        window.scrollTo({ top: targetTop, behavior: 'smooth' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
    return () => cancelAnimationFrame(id);
  }, [submitted]);

  // 1. クライアント側でOSの /api/public/materials から公開資料マスタを動的取得
  useEffect(() => {
    let cancelled = false;

    async function fetchMaterials() {
      try {
        const endpoint = resolveApiEndpoint('/api/public/materials');
        const res = await fetch(endpoint, {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!cancelled && data.success && Array.isArray(data.materials) && data.materials.length > 0) {
          const sanitizedMaterials = data.materials.map((m: MaterialItem) => {
            const fallback = FALLBACK_MATERIALS.find((f) => f.key === m.key);
            const cleanLabel = (m.label || '')
              .replace(/[・\s]*収益シミュレーション[資料]*/g, '')
              .replace(/収益シミュレーション[・\s]*/g, '')
              .replace(/[・\s]*シミュレーション[資料]*/g, '')
              .trim();
            const cleanDesc = (m.description || '')
              .replace(/[・\s]*収益シミュレーション[資料]*/g, '')
              .replace(/収益シミュレーション[・\s]*/g, '')
              .replace(/[・\s]*シミュレーション[資料]*/g, '')
              .trim();
            return {
              ...m,
              label: cleanLabel || fallback?.label || '',
              description: cleanDesc || fallback?.description || '',
              highlights: Array.isArray(m.highlights) && m.highlights.length > 0 ? m.highlights : fallback?.highlights,
            };
          });
          setAvailableMaterials(sanitizedMaterials);

          // URLパラメータに応じた事前選択
          const params = new URLSearchParams(window.location.search);
          const typeParam = params.get('type') || params.get('material') || '';
          if (typeParam === 'care' || typeParam === 'care-package' || typeParam === 'care-package-overview') {
            setSelectedKeys(['care-package-overview']);
          } else if (typeParam === 'management' || typeParam === 'guide' || typeParam === 'management-guide') {
            setSelectedKeys(['management-guide']);
          } else if (typeParam === 'both') {
            setSelectedKeys(data.materials.map((m: MaterialItem) => m.key));
          } else if (typeParam) {
            const matched = data.materials.find((m: MaterialItem) => m.key === typeParam);
            if (matched) setSelectedKeys([matched.key]);
          }
        }
      } catch (e) {
        console.warn('[MaterialForm] 資料マスタ未取得のため既定URL（静的フォールバック）を使用しています:', e);
      }
    }

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const typeParam = params.get('type') || params.get('material') || '';
      if (typeParam === 'care' || typeParam === 'care-package' || typeParam === 'care-package-overview') {
        setSelectedKeys(['care-package-overview']);
      } else if (typeParam === 'management' || typeParam === 'guide' || typeParam === 'management-guide') {
        setSelectedKeys(['management-guide']);
      } else if (typeParam === 'both') {
        setSelectedKeys(['management-guide', 'care-package-overview']);
      }
      let sourceParam = params.get('source');
      if (!sourceParam) {
        try {
          const rawSrc = sessionStorage.getItem('mst_track_source');
          if (rawSrc) {
            const parsed = JSON.parse(rawSrc);
            if (parsed?.value && (!parsed.path || parsed.path === window.location.pathname) && (!parsed.ts || Date.now() - parsed.ts < 600000)) {
              sourceParam = String(parsed.value);
            }
            sessionStorage.removeItem('mst_track_source');
          }
        } catch {}
      }
      if (sourceParam) setSource(sourceParam);

      void fetchMaterials();
    }

    return () => { cancelled = true; };
  }, []);

  const toggleMaterial = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key)
        ? prev.filter((k) => k !== key)
        : [...prev, key]
    );
  };

  const selectAll = () => {
    setSelectedKeys(availableMaterials.map((m) => m.key));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedKeys.length === 0) {
      setErrorMsg('ご希望の資料を1つ以上選択してください。');
      return;
    }

    setLoading(true);
    setErrorMsg('');

    const chosenItems = availableMaterials.filter((m) => selectedKeys.includes(m.key));
    const choiceLabel = chosenItems.map((m) => m.label).join('、');
    const isCareOnly = selectedKeys.length === 1 && selectedKeys[0] === 'care-package-overview';

    try {
      const res = await submitIntakeToCRM({
        slug: 'material-download',
        name: formData.name,
        companyName: formData.company_name,
        email: formData.email,
        phone: formData.phone,
        inquiryType: isCareOnly ? 'care_package' : 'material',
        source: source,
        notes: `【資料請求】ご希望資料: ${choiceLabel}${formData.hear_about ? `\n【認知経路】${formData.hear_about}` : ''}`,
        answers: {
          material_keys: selectedKeys,
          choice_label: choiceLabel,
          q_hear_about: formData.hear_about,
          hear_about: formData.hear_about,
        },
        customFields: {
          material_keys: selectedKeys,
          choice_label: choiceLabel,
          hear_about: formData.hear_about,
        },
      });

      if (res.success) {
        // ラウンド2-6: TimeRex公式URLへのフォールバック ＆ 事前入力クエリ付与
        let targetBookingUrl = res.bookingUrl || OFFICIAL_TIMEREX_BOOKING_URL;
        if (targetBookingUrl.includes('timerex') || targetBookingUrl.includes('booking') || targetBookingUrl.includes('calendar')) {
          const delim = targetBookingUrl.includes('?') ? '&' : '?';
          targetBookingUrl += `${delim}name=${encodeURIComponent(formData.name)}&email=${encodeURIComponent(formData.email)}`;
        }
        setBookingUrl(targetBookingUrl);

        // ラウンド2-2: サーバーレスポンスの materialUrls を優先してダウンロード一覧を構築
        if (res.materialUrls && Array.isArray(res.materialUrls) && res.materialUrls.length > 0) {
          setDownloadUrls(res.materialUrls);
        } else if (res.materialUrl) {
          setDownloadUrls([{ label: choiceLabel, url: res.materialUrl }]);
        } else {
          // フォールバック
          setDownloadUrls(chosenItems.map((m) => ({ key: m.key, label: m.label, url: m.url })));
        }

        setSubmitted(true);
      } else {
        setErrorMsg('送信に失敗しました。時間をおいて再度お試しください。');
      }
    } catch (err) {
      setErrorMsg('エラーが発生しました。通信環境をご確認ください。');
    } finally {
      setLoading(false);
    }
  };

  if (submitted) {
    return (
      <div ref={resultRef} className="bg-white p-8 sm:p-12 rounded-2xl border border-sand-300 shadow-xl space-y-8 animate-fadeIn">
        <div className="text-center space-y-3">
          <div className="w-16 h-16 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto shadow-sm">
            <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200 uppercase tracking-wider">
            請求受付完了
          </span>
          <h3 className="text-2xl sm:text-3xl font-bold font-serif text-slate-900">
            資料請求を受け付けました
          </h3>
          <p className="text-xs sm:text-sm text-gray-600 max-w-lg mx-auto leading-relaxed">
            ご入力いただいたメールアドレス（<strong className="text-slate-900">{formData.email}</strong>）宛てにも資料リンクを送信いたしました。以下のボタンからも今すぐ直接ご覧いただけます。
          </p>
        </div>

        {/* ダウンロードボタン一覧（動的生成） */}
        <div className="p-6 bg-sand-50/80 rounded-2xl border border-sand-200 space-y-3">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block text-center">
            ご請求いただいたPDF資料
          </span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {downloadUrls.map((item, idx) => (
              <a
                key={item.url || idx}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="p-4 bg-brand-900 hover:bg-brand-800 text-white rounded-xl shadow transition text-center flex flex-col justify-center items-center gap-1 group"
              >
                <div className="flex items-center gap-2 font-bold text-sm">
                  <svg className="w-4 h-4 text-brand-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  {item.label}
                </div>
                <span className="text-[11px] text-slate-300 group-hover:text-white">
                  PDFを開く・ダウンロードする →
                </span>
              </a>
            ))}
          </div>
        </div>

        {/* 無料面談・相談案内 */}
        <div className="p-6 bg-brand-50/50 rounded-2xl border border-brand-200 text-center space-y-4">
          <span className="text-xs font-bold text-brand-700 bg-brand-100/60 px-3 py-1 rounded-full uppercase tracking-wider border border-brand-300">
            代表または専任コンサルタントによる個別相談
          </span>
          <h4 className="text-lg sm:text-xl font-bold font-serif text-slate-900">
            資料の内容を自社に落とし込む「30分無料オンライン相談」
          </h4>
          <p className="text-xs text-gray-600 max-w-md mx-auto leading-relaxed">
            「自社の場合、どのツールで自動化できるか」「自社の業態で介護保険外サービスを開業できるか」など、具体的な疑問を直接画面共有しながら相談いただけます。
          </p>

          <div className="pt-2 flex flex-col sm:flex-row justify-center gap-3">
            <a
              href={bookingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-6 py-3.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs sm:text-sm transition shadow-md hover:shadow-lg"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              無料相談の日程を予約する（TimeRex・30分）
            </a>
            <a
              href="https://lin.ee/qWsuD6f"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-5 py-3.5 bg-[#06C755] hover:bg-[#05b34c] text-white font-bold rounded-xl text-xs sm:text-sm transition shadow"
            >
              LINEで質問・日程調整する
            </a>
          </div>
        </div>

        <div className="text-center pt-2">
          <a href="/" className="text-xs font-bold text-brand-700 hover:text-brand-900 underline">
            ← トップページへ戻る
          </a>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="bg-white p-6 sm:p-10 rounded-2xl border border-sand-300 shadow-lg space-y-6">
      <div className="border-b border-sand-200 pb-4">
        <span className="inline-block text-xs font-bold text-brand-700 bg-brand-50 px-3 py-1 rounded-md border border-brand-200">
          無料ダウンロード
        </span>
        <h2 className="text-xl sm:text-2xl font-bold font-serif text-slate-900 mt-2">
          資料請求フォーム
        </h2>
      </div>

      {errorMsg && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-medium">
          {errorMsg}
        </div>
      )}

      {/* 1. ご希望の資料選択（説明・要点付き、単一カラム） */}
      <div className="p-4 sm:p-5 bg-brand-50/60 rounded-2xl border border-brand-200/80 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="text-sm font-bold text-slate-900">
            1. ご希望の資料を選択してください（複数選択可） <span className="text-rose-500">*</span>
          </span>
          <button
            type="button"
            onClick={selectAll}
            className="text-xs text-brand-700 hover:text-brand-900 font-bold underline text-left cursor-pointer"
          >
            全資料を一括選択する
          </button>
        </div>

        <div className="space-y-3">
          {availableMaterials.map((mat) => {
            const isSelected = selectedKeys.includes(mat.key);
            return (
              <label
                key={mat.key}
                className={`p-4 sm:p-5 rounded-xl border transition-all cursor-pointer block select-none ${
                  isSelected
                    ? 'bg-white border-brand-600 shadow-md ring-2 ring-brand-500/20'
                    : 'bg-white/80 border-sand-300 hover:border-sand-400'
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleMaterial(mat.key)}
                    className="mt-1 h-4 w-4 rounded text-brand-600 focus:ring-brand-500 border-sand-300 cursor-pointer shrink-0"
                  />
                  <div className="space-y-2 min-w-0">
                    <div className="text-sm sm:text-base font-bold font-serif text-slate-900 leading-snug">
                      {mat.label}
                    </div>
                    {mat.description && (
                      <p className="text-[13px] sm:text-sm text-slate-600 leading-relaxed">
                        {mat.description}
                      </p>
                    )}
                    {mat.highlights && mat.highlights.length > 0 && (
                      <ul className="pt-0.5 space-y-1 text-[13px] sm:text-sm text-slate-700 leading-snug">
                        {mat.highlights.map((item) => (
                          <li key={item} className="flex items-start gap-2">
                            <span className="text-brand-700 font-bold shrink-0" aria-hidden="true">✓</span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </label>
            );
          })}
        </div>
      </div>

      {/* 2. 連絡先入力欄 */}
      <div className="space-y-4 pt-2">
        <p className="text-sm font-bold text-slate-900">
          2. お届け先・ご連絡先をご入力ください
        </p>

        <div>
          <label className="block text-[13px] sm:text-xs font-bold text-slate-800 mb-1">
            会社名・屋号 <span className="text-gray-400 font-normal">（個人の場合は「個人」とご記入ください）</span>
          </label>
          <input
            type="text"
            value={formData.company_name}
            onChange={(e) => setFormData({ ...formData, company_name: e.target.value })}
            placeholder="例: 有限会社〇〇 / 個人開業準備中"
            className="w-full px-4 py-3 rounded-xl border border-sand-300 focus:outline-none focus:ring-2 focus:ring-brand-500 text-base sm:text-sm"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-[13px] sm:text-xs font-bold text-slate-800 mb-1">
              お名前 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="例: 山田 太郎"
              className="w-full px-4 py-3 rounded-xl border border-sand-300 focus:outline-none focus:ring-2 focus:ring-brand-500 text-base sm:text-sm"
            />
          </div>

          <div>
            <label className="block text-[13px] sm:text-xs font-bold text-slate-800 mb-1">
              メールアドレス <span className="text-rose-500">*</span>
            </label>
            <input
              type="email"
              required
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              placeholder="例: yamada@example.com"
              className="w-full px-4 py-3 rounded-xl border border-sand-300 focus:outline-none focus:ring-2 focus:ring-brand-500 text-base sm:text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-[13px] sm:text-xs font-bold text-slate-800 mb-1">
            電話番号 <span className="text-gray-400 font-normal">（任意）</span>
          </label>
          <input
            type="tel"
            value={formData.phone}
            onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
            placeholder="例: 090-1234-5678"
            className="w-full px-4 py-3 rounded-xl border border-sand-300 focus:outline-none focus:ring-2 focus:ring-brand-500 text-base sm:text-sm"
          />
        </div>

        <div>
          <label className="block text-[13px] sm:text-xs font-bold text-slate-800 mb-1">
            どこで知りましたか？ <span className="text-gray-400 font-normal">（任意）</span>
          </label>
          <select
            value={formData.hear_about}
            onChange={(e) => setFormData({ ...formData, hear_about: e.target.value })}
            className="w-full px-4 py-3 rounded-xl border border-sand-300 focus:outline-none focus:ring-2 focus:ring-brand-500 text-base sm:text-sm bg-white text-slate-800 cursor-pointer"
          >
            <option value="">選択してください（任意）</option>
            <option value="検索">検索（Google / Yahoo等）</option>
            <option value="SNS・YouTube">SNS・YouTube</option>
            <option value="ブログ">ブログ・HPコラム</option>
            <option value="紹介">知人・提携先からの紹介</option>
            <option value="その他">メール・その他</option>
          </select>
        </div>
      </div>

      {/* 個人情報取り扱い */}
      <div className="text-xs text-gray-500 leading-relaxed bg-sand-50/70 p-3.5 rounded-xl border border-sand-200">
        ご入力いただいた情報は、資料送付および関連するご案内のためにのみ利用いたします。詳細は当社の<a href="/privacy/" target="_blank" rel="noopener noreferrer" className="text-brand-700 underline font-semibold hover:text-brand-900">プライバシーポリシー</a>をご確認ください。
      </div>

      <div className="pt-1">
        <button
          type="submit"
          disabled={loading}
          className="w-full py-4 px-6 bg-brand-900 hover:bg-brand-800 text-white font-bold rounded-xl shadow-md transition flex items-center justify-center gap-2 text-sm sm:text-base group disabled:opacity-50"
        >
          {loading ? (
            <span className="animate-pulse">送信中...</span>
          ) : (
            <>
              <span>選択した資料を請求する</span>
              <svg className="w-4 h-4 group-hover:translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
              </svg>
            </>
          )}
        </button>
        <p className="text-xs text-gray-500 text-center mt-2.5 leading-relaxed">
          強引な営業は一切行いません。送信後の画面ですぐにPDF資料をご確認いただけます。
          <br />
          送信内容は<a href="/privacy/" target="_blank" rel="noopener noreferrer" className="text-brand-700 underline font-semibold hover:text-brand-900">プライバシーポリシー</a>に基づき適切に管理いたします。
        </p>
      </div>
    </form>
  );
}
