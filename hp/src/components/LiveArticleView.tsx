import React, { useEffect, useState } from 'react';
import { getLiveArticleBySlug, type Article } from '../data/articles';
import { parseVideoEmbed } from '../lib/videoEmbed';
import { parseArticleBlocks, type InlineSegment } from '../lib/articleBody';

function toSafeHref(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '/services/strategy/';
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? trimmed : '/services/strategy/';
  } catch {
    return '/services/strategy/';
  }
}

function toSafeImageSrc(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '/images/hero-consulting.jpg';
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? trimmed : '/images/hero-consulting.jpg';
  } catch {
    return '/images/hero-consulting.jpg';
  }
}

function resolveSlugFromLocation(): string {
  if (typeof window === 'undefined') return '';
  const searchSlug = new URLSearchParams(window.location.search).get('slug')?.trim();
  const pathname = window.location.pathname || '';
  const match = pathname.match(/^\/media\/([^/]+?)\/?$/);
  const pathSlug = match?.[1] ? decodeURIComponent(match[1]).trim() : '';
  if (pathSlug && pathSlug !== 'view') {
    return pathSlug;
  }
  return searchSlug || '';
}

function renderSegments(segments: InlineSegment[]) {
  return segments.map((seg, idx) => {
    if (seg.kind === 'bold') {
      return (
        <strong key={idx} className="font-bold text-slate-900">
          {seg.text}
        </strong>
      );
    }
    if (seg.kind === 'link') {
      const safeHref = toSafeHref(seg.href);
      const isInternal = safeHref.startsWith('/');
      return (
        <a
          key={idx}
          href={safeHref}
          target={isInternal ? undefined : '_blank'}
          rel={isInternal ? undefined : 'noopener noreferrer'}
          className={`text-brand-700 underline hover:text-brand-900 font-medium ${seg.isAutoLink ? 'break-all' : 'break-words'}`}
        >
          {seg.label}
        </a>
      );
    }
    return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
  });
}

export const LiveArticleView: React.FC = () => {
  const [status, setStatus] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading');
  const [article, setArticle] = useState<Article | null>(null);

  useEffect(() => {
    let active = true;
    const slug = resolveSlugFromLocation();
    if (!slug) {
      setStatus('not_found');
      return;
    }

    getLiveArticleBySlug(slug)
      .then((found) => {
        if (!active) return;
        if (!found) {
          setStatus('not_found');
          document.title = '記事が見つかりません | 有限会社MST 自社メディア';
          return;
        }
        setArticle(found);
        setStatus('ready');
        const fullTitle = `${found.metaTitle || found.title} | 有限会社MST 自社メディア`;
        const canonicalUrl = `https://corp.mstcorp.info/media/${encodeURIComponent(found.slug)}/`;
        document.title = fullTitle;
        const setMeta = (selector: string, attr: string, value: string) => {
          const el = document.querySelector(selector);
          if (el && value) el.setAttribute(attr, value);
        };
        setMeta('link[rel="canonical"]', 'href', canonicalUrl);
        setMeta('meta[name="robots"]', 'content', 'index, follow');
        if (found.summary) {
          setMeta('meta[name="description"]', 'content', found.summary);
          setMeta('meta[property="og:description"]', 'content', found.summary);
          setMeta('meta[name="twitter:description"]', 'content', found.summary);
        }
        setMeta('meta[property="og:title"]', 'content', fullTitle);
        setMeta('meta[name="twitter:title"]', 'content', fullTitle);
        setMeta('meta[property="og:url"]', 'content', canonicalUrl);
        if (found.heroImage) {
          const imgAbs = found.heroImage.startsWith('/') ? `https://corp.mstcorp.info${found.heroImage}` : found.heroImage;
          setMeta('meta[property="og:image"]', 'content', imgAbs);
          setMeta('meta[name="twitter:image"]', 'content', imgAbs);
        }
      })
      .catch(() => {
        if (!active) return;
        setStatus('error');
      });

    return () => {
      active = false;
    };
  }, []);

  if (status === 'loading') {
    return (
      <section className="py-20 sm:py-28 bg-white">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6 animate-pulse">
          <div className="h-5 w-36 bg-sand-200 rounded-full" />
          <div className="h-10 w-3/4 bg-sand-200 rounded-xl" />
          <div className="h-64 w-full bg-sand-100 rounded-2xl border border-sand-200" />
          <div className="space-y-3 pt-4">
            <div className="h-4 w-full bg-sand-100 rounded" />
            <div className="h-4 w-5/6 bg-sand-100 rounded" />
            <div className="h-4 w-4/6 bg-sand-100 rounded" />
          </div>
        </div>
      </section>
    );
  }

  if (status === 'error') {
    return (
      <section className="py-24 sm:py-32 bg-sand-50">
        <div className="max-w-2xl mx-auto px-4 sm:px-6 text-center space-y-6">
          <h1 className="text-2xl sm:text-3xl font-bold font-serif text-slate-900">
            記事の読み込みに失敗しました
          </h1>
          <p className="text-sm sm:text-base text-gray-600 leading-relaxed">
            通信環境をご確認のうえ、再読み込みするか記事一覧へお戻りください。
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-4">
            <a
              href="/media/"
              className="w-full sm:w-auto px-6 py-3 bg-brand-900 hover:bg-brand-800 text-white text-xs font-bold rounded-xl transition"
            >
              自社メディア記事一覧へ
            </a>
            <a
              href="/"
              className="w-full sm:w-auto px-6 py-3 bg-white hover:bg-sand-100 text-slate-800 text-xs font-bold rounded-xl border border-sand-300 transition"
            >
              トップページへ戻る
            </a>
          </div>
        </div>
      </section>
    );
  }

  if (status === 'not_found' || !article) {
    return (
      <section className="py-24 sm:py-32 bg-sand-50">
        <div className="max-w-2xl mx-auto px-4 sm:px-6 text-center space-y-6">
          <span className="inline-block text-xs font-bold tracking-widest uppercase text-brand-700 bg-brand-50 px-3 py-1 rounded-full border border-brand-200">
            404 NOT FOUND
          </span>
          <h1 className="text-2xl sm:text-4xl font-bold font-serif text-slate-900">
            この記事は見つかりませんでした
          </h1>
          <p className="text-sm sm:text-base text-gray-600 leading-relaxed">
            非公開（下書き）に変更されたか、URLが変更された可能性があります。<br className="hidden sm:inline" />
            公開中の記事一覧からお探しの記事をご覧ください。
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-4">
            <a
              href="/media/"
              className="w-full sm:w-auto px-6 py-3 bg-brand-900 hover:bg-brand-800 text-white text-xs font-bold rounded-xl transition"
            >
              自社メディア記事一覧へ
            </a>
            <a
              href="/"
              className="w-full sm:w-auto px-6 py-3 bg-white hover:bg-sand-100 text-slate-800 text-xs font-bold rounded-xl border border-sand-300 transition"
            >
              トップページへ戻る
            </a>
          </div>
        </div>
      </section>
    );
  }

  const relatedService = article.relatedService || {
    name: '経営戦略・利益改善顧問',
    href: '/services/strategy/',
  };
  const leadVideo = parseVideoEmbed(article.videoUrl);
  const contentBlocks = parseArticleBlocks(article.content);
  const safeHeroImage = toSafeImageSrc(article.heroImage);

  return (
    <>
      <section className="bg-gradient-to-b from-brand-950 via-brand-900 to-slate-900 text-white py-14 sm:py-20 border-b border-brand-800">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-4">
          <nav aria-label="パンくずリスト" className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
            <a href="/" className="hover:text-white underline-offset-2 hover:underline">
              ホーム
            </a>
            <span>/</span>
            <a href="/media/" className="hover:text-white underline-offset-2 hover:underline">
              自社メディア
            </a>
            <span>/</span>
            <span className="text-brand-200 truncate max-w-[260px] sm:max-w-md">{article.title}</span>
          </nav>
          <div className="flex items-center gap-3 text-xs">
            <span className="font-bold text-brand-300 bg-brand-800 px-3 py-1 rounded-full border border-brand-700">
              {article.category}
            </span>
            <time className="text-slate-400">{article.publishedAt}</time>
          </div>
          <h1 className="text-2xl sm:text-4xl font-bold font-serif text-white leading-snug">
            {article.title}
          </h1>
        </div>
      </section>

      <article className="py-16 sm:py-20 bg-white">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          {safeHeroImage && (
            <div className="relative h-60 sm:h-80 rounded-2xl overflow-hidden border border-sand-300 shadow-sm mb-10 bg-sand-200">
              <img
                src={safeHeroImage}
                alt={article.title}
                className="w-full h-full object-cover"
                loading="lazy"
                onError={(e) => {
                  const img = e.currentTarget;
                  img.onerror = null;
                  img.src = '/images/hero-consulting.jpg';
                }}
              />
            </div>
          )}

          {article.summary && (
            <div className="p-6 sm:p-8 bg-sand-50 rounded-2xl border border-sand-300 text-sm sm:text-base text-gray-700 leading-relaxed font-medium mb-12">
              {article.summary}
            </div>
          )}

          {leadVideo && (
            <div className="mb-12">
              {leadVideo.kind === 'iframe' ? (
                <div
                  className={`${
                    leadVideo.isVertical ? 'max-w-sm mx-auto aspect-[9/16]' : 'aspect-video w-full'
                  } rounded-2xl overflow-hidden border border-sand-300 shadow-sm bg-slate-950`}
                >
                  <iframe
                    src={leadVideo.embedUrl}
                    title={`${article.title} 解説動画`}
                    className="w-full h-full"
                    loading="lazy"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allowFullScreen
                  />
                </div>
              ) : (
                <div className="rounded-2xl overflow-hidden border border-sand-300 shadow-sm bg-slate-950">
                  <video
                    src={leadVideo.videoUrl}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full max-h-[540px]"
                  />
                </div>
              )}
            </div>
          )}

          <div className="space-y-6 text-sm sm:text-base text-gray-800 leading-relaxed font-light">
            {contentBlocks.map((block, idx) => {
              if (block.kind === 'video') {
                return block.video.kind === 'iframe' ? (
                  <div
                    key={idx}
                    className={`my-6 ${
                      block.video.isVertical ? 'max-w-sm mx-auto aspect-[9/16]' : 'aspect-video w-full'
                    } rounded-2xl overflow-hidden border border-sand-300 shadow-sm bg-slate-950`}
                  >
                    <iframe
                      src={block.video.embedUrl}
                      title={`${article.title} 埋め込み動画`}
                      className="w-full h-full"
                      loading="lazy"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      referrerPolicy="strict-origin-when-cross-origin"
                      allowFullScreen
                    />
                  </div>
                ) : (
                  <div
                    key={idx}
                    className="my-6 rounded-2xl overflow-hidden border border-sand-300 shadow-sm bg-slate-950"
                  >
                    <video
                      src={block.video.videoUrl}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full max-h-[540px]"
                    />
                  </div>
                );
              }

              if (block.kind === 'hr') {
                return <hr key={idx} className="my-8 border-t border-sand-300" />;
              }

              if (block.kind === 'h2') {
                return (
                  <h2
                    key={idx}
                    className="text-xl sm:text-2xl font-bold font-serif text-slate-900 pt-6 pb-2 border-b border-sand-200"
                  >
                    {renderSegments(block.segments)}
                  </h2>
                );
              }

              if (block.kind === 'h3') {
                return (
                  <h3 key={idx} className="text-base sm:text-lg font-bold text-slate-900 pt-3">
                    {renderSegments(block.segments)}
                  </h3>
                );
              }

              if (block.kind === 'checklist') {
                return (
                  <ul key={idx} className="space-y-2.5 pl-1 list-none text-gray-800">
                    {block.items.map((item, itemIdx) => (
                      <li key={itemIdx} className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={item.checked}
                          readOnly
                          disabled
                          aria-label={item.checked ? 'チェック済み項目' : '未チェック項目'}
                          className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-brand-700 accent-brand-700 cursor-default"
                        />
                        <span className="flex-1 leading-relaxed">{renderSegments(item.segments)}</span>
                      </li>
                    ))}
                  </ul>
                );
              }

              if (block.kind === 'ul') {
                return (
                  <ul key={idx} className="list-disc pl-6 space-y-2 text-gray-800">
                    {block.items.map((item, itemIdx) => (
                      <li key={itemIdx}>{renderSegments(item)}</li>
                    ))}
                  </ul>
                );
              }

              if (block.kind === 'ol') {
                return (
                  <ol key={idx} className="list-decimal pl-6 space-y-2 text-gray-800">
                    {block.items.map((item, itemIdx) => (
                      <li key={itemIdx}>{renderSegments(item)}</li>
                    ))}
                  </ol>
                );
              }

              return <p key={idx}>{renderSegments(block.segments)}</p>;
            })}
          </div>

          <div className="mt-16 pt-12 border-t border-sand-300 space-y-8">
            <h3 className="text-xl font-bold font-serif text-slate-900 text-center">
              この記事に関連する支援・アクション
            </h3>

            <div className="p-6 bg-sand-100 rounded-2xl border border-sand-300 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div>
                <span className="text-xs font-bold text-brand-700">おすすめの関連サービス</span>
                <div className="text-base font-bold text-slate-900 font-serif mt-0.5">
                  {relatedService.name}
                </div>
              </div>
              <a
                href={toSafeHref(relatedService.href)}
                className="shrink-0 px-6 py-2.5 bg-brand-900 hover:bg-brand-800 text-white font-bold rounded-lg text-xs transition"
              >
                サービス詳細を見る →
              </a>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-white p-6 rounded-2xl border border-sand-300 shadow-sm flex flex-col justify-between">
                <div className="space-y-2">
                  <span className="text-xs font-bold text-brand-700 bg-brand-50 px-2 py-0.5 rounded">
                    3分無料
                  </span>
                  <h4 className="text-sm font-bold text-slate-900">経営ボトルネック診断</h4>
                  <p className="text-xs text-gray-500">自社の属人化・利益構造の課題を全5問で判定。</p>
                </div>
                <div className="pt-4">
                  <a
                    href="/diagnosis/"
                    data-track-source={`media_${article.slug}`}
                    className="block w-full py-2.5 bg-brand-900 text-white text-xs font-bold text-center rounded-lg hover:bg-brand-800 transition"
                  >
                    診断を受ける
                  </a>
                </div>
              </div>

              <div className="bg-white p-6 rounded-2xl border border-sand-300 shadow-sm flex flex-col justify-between">
                <div className="space-y-2">
                  <span className="text-xs font-bold text-green-700 bg-green-50 px-2 py-0.5 rounded">
                    PDF資料
                  </span>
                  <h4 className="text-sm font-bold text-slate-900">経営改善実務ガイド</h4>
                  <p className="text-xs text-gray-500">
                    仕組み化プロセスを凝縮した全13スライド資料。フォームからご請求いただけます。
                  </p>
                </div>
                <div className="pt-4">
                  <a
                    href="/materials/"
                    data-track-source={`media_${article.slug}`}
                    className="block w-full py-2.5 bg-brand-900 text-white text-xs font-bold text-center rounded-lg hover:bg-brand-800 transition"
                  >
                    資料をダウンロード
                  </a>
                </div>
              </div>

              <div className="bg-white p-6 rounded-2xl border border-sand-300 shadow-sm flex flex-col justify-between">
                <div className="space-y-2">
                  <span className="text-xs font-bold text-[#06C755] bg-green-50 px-2 py-0.5 rounded">
                    チャット相談
                  </span>
                  <h4 className="text-sm font-bold text-slate-900">公式LINEで無料相談</h4>
                  <p className="text-xs text-gray-500">代表・大橋と1対1トークで気軽にご相談。</p>
                </div>
                <div className="pt-4">
                  <a
                    href="https://lin.ee/qWsuD6f"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block w-full py-2.5 bg-[#06C755] text-white text-xs font-bold text-center rounded-lg hover:opacity-90 transition"
                  >
                    LINEで相談する
                  </a>
                </div>
              </div>
            </div>

            <div className="text-center pt-4">
              <a
                href="/contact/"
                data-track-source={`media_${article.slug}`}
                className="text-xs text-brand-700 underline font-semibold hover:text-brand-900"
              >
                または共通問い合わせフォームから相談する →
              </a>
            </div>
          </div>
        </div>
      </article>
    </>
  );
};

export default LiveArticleView;
