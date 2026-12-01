import { d as supabase } from './supabase_DLLLad1Q.mjs';

const CATEGORY_IMAGE_MAP = {
  management: "/images/service-strategy.jpg",
  operations: "/images/service-it-dx.jpg",
  marketing: "/images/service-marketing.jpg",
  "it-dx": "/images/service-system.jpg",
  "new-business": "/images/consulting-meeting.jpg"
};
const DEFAULT_HERO_IMAGE = "/images/hero-consulting.jpg";
const CATEGORY_MAP = {
  management: { name: "経営改善・利益改善", slug: "management" },
  operations: { name: "業務改善・業務効率化", slug: "operations" },
  marketing: { name: "マーケティング・集客", slug: "marketing" },
  "it-dx": { name: "IT・DX・AI活用", slug: "it-dx" },
  "new-business": { name: "新規事業・事業づくり", slug: "new-business" }
};
const CATEGORY_THEME = {
  management: { bgGradient: "from-blue-900 to-slate-900", accentColor: "text-brand-300" },
  operations: { bgGradient: "from-slate-800 to-slate-950", accentColor: "text-slate-300" },
  marketing: { bgGradient: "from-emerald-950 to-slate-900", accentColor: "text-emerald-300" },
  "it-dx": { bgGradient: "from-brand-900 to-slate-900", accentColor: "text-brand-300" },
  "new-business": { bgGradient: "from-amber-950 to-slate-900", accentColor: "text-amber-300" }
};
const DEFAULT_THEME = { bgGradient: "from-brand-900 to-slate-900", accentColor: "text-brand-300" };
async function getLiveArticles() {
  if (!supabase) {
    throw new Error("Supabase client is not initialized. Please ensure PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY are configured.");
  }
  const { data, error } = await supabase.from("mst_ai_acquisition_records").select("*").eq("record_type", "article").order("updated_at", { ascending: false });
  if (error) {
    throw new Error(`Failed to load articles from Supabase: ${error.message} (code: ${error.code})`);
  }
  if (!data || data.length === 0) {
    return [];
  }
  const remoteArticles = data.filter((row) => {
    const payload = row.payload || {};
    const status = row.status || payload.publishStatus || "";
    return ["公開", "published", "公開済み"].includes(status);
  }).map((row) => {
    const p = row.payload || {};
    const slug = p.slug || row.id || `article-${row.created_at?.slice(0, 10)}`;
    const category = p.category || "経営改善・利益改善";
    const categorySlug = Object.values(CATEGORY_MAP).find((c) => c.name === category)?.slug || "management";
    const rawBody = p.body || p.content || "";
    const contentLines = rawBody.split(/\n\n+|\r\n\r\n+/).map((s) => s.trim()).filter(Boolean);
    const publishedAt = p.publishedDate || row.created_at?.slice(0, 10)?.replace(/-/g, ".") || "2026.10.29";
    const summary = p.metaDescription || p.excerpt || p.summary || "";
    const heroImage = p.heroImage || p.thumbnail || p.image || CATEGORY_IMAGE_MAP[categorySlug] || DEFAULT_HERO_IMAGE;
    return {
      id: row.id,
      slug,
      title: row.title || p.metaTitle || "無題の記事",
      category,
      categorySlug,
      publishedAt,
      updatedAt: typeof row.updated_at === "string" ? row.updated_at : typeof row.created_at === "string" ? row.created_at : void 0,
      date: publishedAt,
      summary,
      description: summary,
      heroImage,
      videoUrl: typeof p.videoUrl === "string" && p.videoUrl.trim() ? p.videoUrl.trim() : void 0,
      content: contentLines.length > 0 ? contentLines : [p.body || ""],
      thumbnailTheme: {
        bgGradient: (CATEGORY_THEME[categorySlug] || DEFAULT_THEME).bgGradient,
        icon: p.icon || "file-text",
        accentColor: (CATEGORY_THEME[categorySlug] || DEFAULT_THEME).accentColor
      },
      relatedService: p.relatedServiceName ? {
        name: p.relatedServiceName,
        href: normalizeInternalHref(p.relatedServiceHref || "/services/")
      } : {
        name: "経営戦略・利益改善顧問",
        href: "/services/strategy/"
      }
    };
  });
  return remoteArticles;
}
async function getLiveArticleBySlug(slug) {
  const clean = (slug || "").trim().replace(/^\/+|\/+$/g, "");
  if (!clean) return null;
  const articles = await getLiveArticles();
  const normalized = clean.toLowerCase();
  return articles.find((a) => a.slug === clean || a.slug.toLowerCase() === normalized) || articles.find((a) => a.id === clean) || null;
}
function normalizeInternalHref(href) {
  if (!href.startsWith("/")) return href;
  const [pathAndQuery, hash = ""] = href.split("#");
  const [pathname, query = ""] = pathAndQuery.split("?");
  const resolvedPath = pathname === "/care-package" || pathname === "/care-package/" ? "/services/care-package/" : pathname;
  if (!resolvedPath || resolvedPath === "/" || resolvedPath.endsWith("/") || /\.[a-z0-9]+$/i.test(resolvedPath)) {
    return `${resolvedPath}${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
  }
  return `${resolvedPath}/${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
}

export { getLiveArticleBySlug as a, getLiveArticles as g };
