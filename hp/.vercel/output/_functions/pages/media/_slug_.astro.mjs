import { e as createAstro, f as createComponent, k as renderComponent, r as renderTemplate, m as maybeRenderHead, h as addAttribute } from '../../chunks/astro/server_GmKG_ZTb.mjs';
import 'piccolore';
import { $ as $$Layout } from '../../chunks/Layout_CV9KvOnE.mjs';
import { a as getLiveArticleBySlug } from '../../chunks/articles_nYCU_SsV.mjs';
export { renderers } from '../../renderers.mjs';

function parseVideoEmbed(rawUrl) {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com" || host === "youtu.be") {
    let videoId = "";
    let isVertical = false;
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (host === "youtu.be") {
      videoId = segments[0] || "";
    } else if (parsed.pathname === "/watch") {
      videoId = parsed.searchParams.get("v") || "";
    } else if (segments[0] === "shorts" && segments[1]) {
      videoId = segments[1];
      isVertical = true;
    } else if ((segments[0] === "embed" || segments[0] === "live") && segments[1]) {
      videoId = segments[1];
    }
    if (/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      return {
        kind: "iframe",
        provider: "youtube",
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
        sourceUrl: trimmed,
        isVertical
      };
    }
    return null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const segments = parsed.pathname.split("/").filter(Boolean);
    const candidate = host === "player.vimeo.com" && segments[0] === "video" ? segments[1] : segments[0];
    if (candidate && /^\d{5,15}$/.test(candidate)) {
      return {
        kind: "iframe",
        provider: "vimeo",
        embedUrl: `https://player.vimeo.com/video/${candidate}`,
        sourceUrl: trimmed
      };
    }
    return null;
  }
  if (parsed.protocol === "https:" && /\.(mp4|webm|mov|m4v)$/i.test(parsed.pathname)) {
    return {
      kind: "video",
      provider: "direct",
      videoUrl: trimmed,
      sourceUrl: trimmed
    };
  }
  return null;
}
function extractVideoFromParagraph(paragraph) {
  const trimmed = (paragraph || "").trim();
  if (!trimmed) return null;
  const directiveMatch = trimmed.match(/^\{\{\s*video\s*:\s*(https?:\/\/[^\s}]+)\s*\}\}$/i);
  if (directiveMatch) {
    return parseVideoEmbed(directiveMatch[1]);
  }
  const markdownMatch = trimmed.match(/^\[video\]\(\s*(https?:\/\/[^\s)]+)\s*\)$/i);
  if (markdownMatch) {
    return parseVideoEmbed(markdownMatch[1]);
  }
  if (/\s/.test(trimmed)) {
    return null;
  }
  return parseVideoEmbed(trimmed);
}

function isSafeHref(rawUrl) {
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("/")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
function parseInlineSegments(text) {
  const segments = [];
  const tokenRegex = /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match;
  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: "text", text: text.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      segments.push({ kind: "bold", text: token.slice(2, -2) });
    } else {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && isSafeHref(linkMatch[2])) {
        segments.push({ kind: "link", label: linkMatch[1], href: linkMatch[2].trim() });
      } else {
        segments.push({ kind: "text", text: token });
      }
    }
    lastIndex = tokenRegex.lastIndex;
  }
  if (lastIndex < text.length) {
    segments.push({ kind: "text", text: text.slice(lastIndex) });
  }
  return segments.length > 0 ? segments : [{ kind: "text", text }];
}
function parseArticleBlocks(paragraphs) {
  const blocks = [];
  for (const rawBlock of paragraphs) {
    const trimmed = (rawBlock || "").trim();
    if (!trimmed) continue;
    const standaloneVideo = extractVideoFromParagraph(trimmed);
    if (standaloneVideo) {
      blocks.push({ kind: "video", video: standaloneVideo });
      continue;
    }
    const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    let idx = 0;
    while (idx < lines.length) {
      const line = lines[idx];
      const lineVideo = extractVideoFromParagraph(line);
      if (lineVideo) {
        blocks.push({ kind: "video", video: lineVideo });
        idx += 1;
        continue;
      }
      const mdLinkOnly = line.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (mdLinkOnly) {
        const linkedVideo = extractVideoFromParagraph(mdLinkOnly[2]);
        if (linkedVideo) {
          blocks.push({ kind: "video", video: linkedVideo });
          idx += 1;
          continue;
        }
      }
      if (line.startsWith("### ")) {
        blocks.push({ kind: "h3", segments: parseInlineSegments(line.slice(4).trim()) });
        idx += 1;
        continue;
      }
      if (line.startsWith("## ")) {
        blocks.push({ kind: "h2", segments: parseInlineSegments(line.slice(3).trim()) });
        idx += 1;
        continue;
      }
      if (/^[-*・]\s+/.test(line)) {
        const items = [];
        while (idx < lines.length && /^[-*・]\s+/.test(lines[idx])) {
          items.push(parseInlineSegments(lines[idx].replace(/^[-*・]\s+/, "").trim()));
          idx += 1;
        }
        blocks.push({ kind: "ul", items });
        continue;
      }
      if (/^\d+\.\s+/.test(line)) {
        const items = [];
        while (idx < lines.length && /^\d+\.\s+/.test(lines[idx])) {
          items.push(parseInlineSegments(lines[idx].replace(/^\d+\.\s+/, "").trim()));
          idx += 1;
        }
        blocks.push({ kind: "ol", items });
        continue;
      }
      const textLines = [];
      while (idx < lines.length && !lines[idx].startsWith("## ") && !lines[idx].startsWith("### ") && !/^[-*・]\s+/.test(lines[idx]) && !/^\d+\.\s+/.test(lines[idx]) && !extractVideoFromParagraph(lines[idx])) {
        textLines.push(lines[idx]);
        idx += 1;
      }
      if (textLines.length > 0) {
        blocks.push({ kind: "paragraph", segments: parseInlineSegments(textLines.join(" ")) });
      }
    }
  }
  return blocks;
}

const $$Astro = createAstro("https://corp.mstcorp.info");
const prerender = false;
const $$slug = createComponent(async ($$result, $$props, $$slots) => {
  const Astro2 = $$result.createAstro($$Astro, $$props, $$slots);
  Astro2.self = $$slug;
  const slugParam = (Astro2.params.slug || "").trim();
  const article = slugParam ? await getLiveArticleBySlug(slugParam) : null;
  if (!article) {
    Astro2.response.status = 404;
    Astro2.response.headers.set("Cache-Control", "no-store");
  } else {
    Astro2.response.headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  }
  function toIsoDate(raw, fallback) {
    const target = (raw || "").trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(target)) return target;
    const dotted = target.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})$/);
    if (dotted) {
      return `${dotted[1]}-${dotted[2].padStart(2, "0")}-${dotted[3].padStart(2, "0")}`;
    }
    return fallback || "2026-10-29";
  }
  const siteOrigin = "https://corp.mstcorp.info";
  const articleUrl = article ? `${siteOrigin}/media/${article.slug}/` : `${siteOrigin}/media/`;
  const absoluteImage = article ? new URL(article.heroImage || "/images/hero-consulting.jpg", siteOrigin).toString() : `${siteOrigin}/og-image.png`;
  const datePublished = article ? toIsoDate(article.publishedAt) : "2026-10-29";
  const dateModified = article ? toIsoDate(article.updatedAt, datePublished) : datePublished;
  const relatedService = article?.relatedService || {
    name: "\u7D4C\u55B6\u6226\u7565\u30FB\u5229\u76CA\u6539\u5584\u9867\u554F",
    href: "/services/strategy/"
  };
  const leadVideo = article ? parseVideoEmbed(article.videoUrl) : null;
  const contentBlocks = article ? parseArticleBlocks(article.content) : [];
  const articleJsonLd = article ? {
    "@context": "https://schema.org",
    "@type": "Article",
    "mainEntityOfPage": {
      "@type": "WebPage",
      "@id": articleUrl
    },
    "headline": article.title,
    "description": article.summary || article.description || article.title,
    "image": [absoluteImage],
    "articleSection": article.category,
    "datePublished": datePublished,
    "dateModified": dateModified,
    "inLanguage": "ja",
    "author": {
      "@type": "Person",
      "name": "\u5927\u6A4B \u771F\u4EBA",
      "jobTitle": "\u4EE3\u8868\u53D6\u7DE0\u5F79",
      "worksFor": {
        "@id": `${siteOrigin}/#organization`
      }
    },
    "publisher": {
      "@id": `${siteOrigin}/#organization`
    },
    "about": [
      { "@type": "Thing", "name": article.category },
      { "@type": "Place", "name": "\u5C90\u961C\u770C\u5927\u57A3\u5E02" }
    ]
  } : void 0;
  return renderTemplate`${!article ? renderTemplate`${renderComponent($$result, "Layout", $$Layout, { "title": "\u8A18\u4E8B\u304C\u898B\u3064\u304B\u308A\u307E\u305B\u3093 | \u6709\u9650\u4F1A\u793EMST \u81EA\u793E\u30E1\u30C7\u30A3\u30A2", "description": "\u6307\u5B9A\u3055\u308C\u305F\u8A18\u4E8B\u306F\u73FE\u5728\u516C\u958B\u3055\u308C\u3066\u3044\u306A\u3044\u304B\u3001URL\u304C\u5909\u66F4\u3055\u308C\u305F\u53EF\u80FD\u6027\u304C\u3042\u308A\u307E\u3059\u3002", "noindex": true, "breadcrumbs": [
    { name: "\u30DB\u30FC\u30E0", url: "/" },
    { name: "\u304A\u5F79\u7ACB\u3061\u60C5\u5831\u30FB\u81EA\u793E\u30E1\u30C7\u30A3\u30A2", url: "/media/" }
  ] }, { "default": async ($$result2) => renderTemplate`${maybeRenderHead()}<section class="py-24 sm:py-32 bg-sand-50"><div class="max-w-2xl mx-auto px-4 sm:px-6 text-center space-y-6"><span class="inline-block text-xs font-bold tracking-widest uppercase text-brand-700 bg-brand-50 px-3 py-1 rounded-full border border-brand-200">
404 NOT FOUND
</span><h1 class="text-2xl sm:text-4xl font-bold font-serif text-slate-900">
この記事は見つかりませんでした
</h1><p class="text-sm sm:text-base text-gray-600 leading-relaxed">
非公開（下書き）に変更されたか、URLが変更された可能性があります。<br class="hidden sm:inline">
公開中の記事一覧からお探しの記事をご覧ください。
</p><div class="flex flex-col sm:flex-row items-center justify-center gap-3 pt-4"><a href="/media/" class="w-full sm:w-auto px-6 py-3 bg-brand-900 hover:bg-brand-800 text-white text-xs font-bold rounded-xl transition">
自社メディア記事一覧へ
</a><a href="/" class="w-full sm:w-auto px-6 py-3 bg-white hover:bg-sand-100 text-slate-800 text-xs font-bold rounded-xl border border-sand-300 transition">
トップページへ戻る
</a></div></div></section>` })}` : renderTemplate`${renderComponent($$result, "Layout", $$Layout, { "title": `${article.title} | \u6709\u9650\u4F1A\u793EMST \u81EA\u793E\u30E1\u30C7\u30A3\u30A2`, "description": article.summary || `${article.title}\uFF5C\u5C90\u961C\u770C\u5927\u57A3\u5E02\u306E\u6709\u9650\u4F1A\u793EMST\u304C\u304A\u5C4A\u3051\u3059\u308B\u7D4C\u55B6\u6539\u5584\u30FB\u696D\u52D9DX\u306E\u5B9F\u52D9\u30CE\u30A6\u30CF\u30A6\u3002`, "keywords": `${article.category},\u5C90\u961C\u770C\u5927\u57A3\u5E02,\u4E2D\u5C0F\u4F01\u696D \u7D4C\u55B6\u6539\u5584,\u696D\u52D9\u52B9\u7387\u5316,DX,\u6709\u9650\u4F1A\u793EMST`, "ogType": "article", "breadcrumbs": [
    { name: "\u30DB\u30FC\u30E0", url: "/" },
    { name: "\u304A\u5F79\u7ACB\u3061\u60C5\u5831\u30FB\u81EA\u793E\u30E1\u30C7\u30A3\u30A2", url: "/media/" },
    { name: article.title, url: `/media/${article.slug}/` }
  ], "jsonLd": articleJsonLd }, { "default": async ($$result2) => renderTemplate`<section class="bg-gradient-to-b from-brand-950 via-brand-900 to-slate-900 text-white py-14 sm:py-20 border-b border-brand-800"><div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-4"><nav aria-label="パンくずリスト" class="flex flex-wrap items-center gap-1.5 text-xs text-slate-300"><a href="/" class="hover:text-white underline-offset-2 hover:underline">ホーム</a><span>/</span><a href="/media/" class="hover:text-white underline-offset-2 hover:underline">自社メディア</a><span>/</span><span class="text-brand-200 truncate max-w-[260px] sm:max-w-md">${article.title}</span></nav><div class="flex items-center gap-3 text-xs"><span class="font-bold text-brand-300 bg-brand-800 px-3 py-1 rounded-full border border-brand-700">${article.category}</span><time${addAttribute(datePublished, "datetime")} class="text-slate-400">${article.publishedAt}</time></div><h1 class="text-2xl sm:text-4xl font-bold font-serif text-white leading-snug">${article.title}</h1></div></section><article class="py-16 sm:py-20 bg-white"><div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8"><!-- アイキャッチ画像 -->${article.heroImage && renderTemplate`<div class="relative h-60 sm:h-80 rounded-2xl overflow-hidden border border-sand-300 shadow-sm mb-10 bg-sand-200"><img${addAttribute(article.heroImage, "src")}${addAttribute(article.title, "alt")} class="w-full h-full object-cover" loading="lazy" onerror="this.onerror=null; this.src='/images/hero-consulting.jpg';"></div>`}<!-- リード文 -->${article.summary && renderTemplate`<div class="p-6 sm:p-8 bg-sand-50 rounded-2xl border border-sand-300 text-sm sm:text-base text-gray-700 leading-relaxed font-medium mb-12">${article.summary}</div>`}<!-- 解説動画（動画URL設定時） -->${leadVideo && renderTemplate`<div class="mb-12">${leadVideo.kind === "iframe" ? renderTemplate`<div${addAttribute(`${leadVideo.isVertical ? "max-w-sm mx-auto aspect-[9/16]" : "aspect-video w-full"} rounded-2xl overflow-hidden border border-sand-300 shadow-sm bg-slate-950`, "class")}><iframe${addAttribute(leadVideo.embedUrl, "src")}${addAttribute(`${article.title} \u89E3\u8AAC\u52D5\u753B`, "title")} class="w-full h-full" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>` : renderTemplate`<div class="rounded-2xl overflow-hidden border border-sand-300 shadow-sm bg-slate-950"><video${addAttribute(leadVideo.videoUrl, "src")} controls playsinline preload="metadata" class="w-full max-h-[540px]"></video></div>`}</div>`}<!-- 本文段落 --><div class="space-y-6 text-sm sm:text-base text-gray-800 leading-relaxed font-light">${contentBlocks.map((block) => {
    const renderSegments = (segments) => segments.map(
      (seg) => seg.kind === "bold" ? renderTemplate`<strong class="font-bold text-slate-900">${seg.text}</strong>` : seg.kind === "link" ? renderTemplate`<a${addAttribute(seg.href, "href")}${addAttribute(seg.href.startsWith("/") ? void 0 : "_blank", "target")}${addAttribute(seg.href.startsWith("/") ? void 0 : "noopener noreferrer", "rel")} class="text-brand-700 underline hover:text-brand-900 font-medium">${seg.label}</a>` : seg.text
    );
    if (block.kind === "video") {
      return block.video.kind === "iframe" ? renderTemplate`<div${addAttribute(`my-6 ${block.video.isVertical ? "max-w-sm mx-auto aspect-[9/16]" : "aspect-video w-full"} rounded-2xl overflow-hidden border border-sand-300 shadow-sm bg-slate-950`, "class")}><iframe${addAttribute(block.video.embedUrl, "src")}${addAttribute(`${article.title} \u57CB\u3081\u8FBC\u307F\u52D5\u753B`, "title")} class="w-full h-full" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>` : renderTemplate`<div class="my-6 rounded-2xl overflow-hidden border border-sand-300 shadow-sm bg-slate-950"><video${addAttribute(block.video.videoUrl, "src")} controls playsinline preload="metadata" class="w-full max-h-[540px]"></video></div>`;
    }
    if (block.kind === "h2") {
      return renderTemplate`<h2 class="text-xl sm:text-2xl font-bold font-serif text-slate-900 pt-6 pb-2 border-b border-sand-200">${renderSegments(block.segments)}</h2>`;
    }
    if (block.kind === "h3") {
      return renderTemplate`<h3 class="text-base sm:text-lg font-bold text-slate-900 pt-3">${renderSegments(block.segments)}</h3>`;
    }
    if (block.kind === "ul") {
      return renderTemplate`<ul class="list-disc pl-6 space-y-2 text-gray-800">${block.items.map((item) => renderTemplate`<li>${renderSegments(item)}</li>`)}</ul>`;
    }
    if (block.kind === "ol") {
      return renderTemplate`<ol class="list-decimal pl-6 space-y-2 text-gray-800">${block.items.map((item) => renderTemplate`<li>${renderSegments(item)}</li>`)}</ol>`;
    }
    return renderTemplate`<p>${renderSegments(block.segments)}</p>`;
  })}</div><!-- 設計書指定：記事末尾に設置する各種CTA導線群 --><div class="mt-16 pt-12 border-t border-sand-300 space-y-8"><h3 class="text-xl font-bold font-serif text-slate-900 text-center">
この記事に関連する支援・アクション
</h3><!-- 関連サービス誘導カード --><div class="p-6 bg-sand-100 rounded-2xl border border-sand-300 flex flex-col sm:flex-row items-center justify-between gap-4"><div><span class="text-xs font-bold text-brand-700">おすすめの関連サービス</span><div class="text-base font-bold text-slate-900 font-serif mt-0.5">${relatedService.name}</div></div><a${addAttribute(relatedService.href, "href")} class="shrink-0 px-6 py-2.5 bg-brand-900 hover:bg-brand-800 text-white font-bold rounded-lg text-xs transition">
サービス詳細を見る →
</a></div><!-- 3大アクションバナー群 --><div class="grid grid-cols-1 md:grid-cols-3 gap-6"><!-- 無料診断 --><div class="bg-white p-6 rounded-2xl border border-sand-300 shadow-sm flex flex-col justify-between"><div class="space-y-2"><span class="text-xs font-bold text-brand-700 bg-brand-50 px-2 py-0.5 rounded">3分無料</span><h4 class="text-sm font-bold text-slate-900">経営ボトルネック診断</h4><p class="text-xs text-gray-500">自社の属人化・利益構造の課題を全5問で判定。</p></div><div class="pt-4"><a href="/diagnosis/"${addAttribute(`media_${article.slug}`, "data-track-source")} class="block w-full py-2.5 bg-brand-900 text-white text-xs font-bold text-center rounded-lg hover:bg-brand-800 transition">
診断を受ける
</a></div></div><!-- 資料請求 --><div class="bg-white p-6 rounded-2xl border border-sand-300 shadow-sm flex flex-col justify-between"><div class="space-y-2"><span class="text-xs font-bold text-green-700 bg-green-50 px-2 py-0.5 rounded">PDF資料</span><h4 class="text-sm font-bold text-slate-900">経営改善実務ガイド</h4><p class="text-xs text-gray-500">仕組み化プロセスを凝縮した全13スライド資料。フォームからご請求いただけます。</p></div><div class="pt-4"><a href="/materials/"${addAttribute(`media_${article.slug}`, "data-track-source")} class="block w-full py-2.5 bg-brand-900 text-white text-xs font-bold text-center rounded-lg hover:bg-brand-800 transition">
資料をダウンロード
</a></div></div><!-- LINE相談 --><div class="bg-white p-6 rounded-2xl border border-sand-300 shadow-sm flex flex-col justify-between"><div class="space-y-2"><span class="text-xs font-bold text-[#06C755] bg-green-50 px-2 py-0.5 rounded">チャット相談</span><h4 class="text-sm font-bold text-slate-900">公式LINEで無料相談</h4><p class="text-xs text-gray-500">代表・大橋と1対1トークで気軽にご相談。</p></div><div class="pt-4"><a href="https://lin.ee/qWsuD6f" target="_blank" rel="noopener noreferrer" class="block w-full py-2.5 bg-[#06C755] text-white text-xs font-bold text-center rounded-lg hover:opacity-90 transition">
LINEで相談する
</a></div></div></div><div class="text-center pt-4"><a href="/contact/"${addAttribute(`media_${article.slug}`, "data-track-source")} class="text-xs text-brand-700 underline font-semibold hover:text-brand-900">
または共通問い合わせフォームから相談する →
</a></div></div></div></article>` })}`}`;
}, "/app/applet/hp/src/pages/media/[slug].astro", void 0);

const $$file = "/app/applet/hp/src/pages/media/[slug].astro";
const $$url = "/media/[slug]/";

const _page = /*#__PURE__*/Object.freeze(/*#__PURE__*/Object.defineProperty({
  __proto__: null,
  default: $$slug,
  file: $$file,
  prerender,
  url: $$url
}, Symbol.toStringTag, { value: 'Module' }));

const page = () => _page;

export { page };
