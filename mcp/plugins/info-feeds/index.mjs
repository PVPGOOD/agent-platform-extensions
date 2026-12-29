import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultCatalogPath = path.resolve(here, "../../feeds-catalog.json");

const TOOLSETS = [
  { id: "daily_digests", label: "每日科技与 AI 日报（TLDR AI/Tech / MIT TR / TechCrunch / Ars / 阮一峰周刊）" },
  { id: "community", label: "科技与开源社区（Hacker News / Lobsters / 9to5Linux / Phoronix / LWN）" },
  { id: "ai_blogs", label: "AI 官方技术博客（OpenAI / Anthropic / Google DeepMind & AI / Hugging Face）" },
  { id: "papers", label: "AI 论文与前沿（Hugging Face Daily Papers / arXiv AI+ML+NLP）" },
  { id: "engineering_blogs", label: "工程技术博客（Simon Willison / Cloudflare / GitHub / .NET / Rust / Vercel）" },
  { id: "security", label: "CVE 与安全情报（CISA KEV / GitHub Security Advisories / CISA 公告 / BleepingComputer / THN）" },
  { id: "world_news", label: "国际与全球要闻（BBC World / CNA 亚洲新闻台 / Al Jazeera / Guardian / NHK / 德国之声中文）" },
];

const CATEGORY_TABS = [
  { value: "all", label: "全部精选" },
  { value: "daily_digests", label: "每日日报" },
  { value: "official_blogs", label: "AI 官方博客" },
  { value: "ai", label: "AI 综合" },
  { value: "papers", label: "论文前沿" },
  { value: "engineering", label: "工程与社区" },
  { value: "security", label: "CVE 与安全" },
  { value: "world", label: "国际要闻" },
];

const TIME_TABS = [
  { value: "24h", label: "24小时" },
  { value: "7d", label: "近7天" },
  { value: "30d", label: "近30天" },
];

export const manifest = {
  schemaVersion: 1,
  id: "info-feeds",
  name: "科技、AI 资讯与维基百科资料库（内置只读）",
  navLabel: "资讯资料库",
  icon: "search",
  description:
    "免 API Key 聚合 Hacker News、Lobsters、Hugging Face Daily Papers、arXiv、OpenAI / Anthropic / Google / Cloudflare / .NET 官方博客、中英文维基百科词条查询及自定义 RSS 订阅。实时预览直接复用宿主组件包。",
  category: "research",
  defaultEnabled: false,
  secretSlots: [],
  fields: [
    {
      key: "customRssUrls",
      kind: "text",
      label: "自定义 RSS / Atom 订阅链接（可选，逗号分隔）",
      description: "仅允许公开 https:// RSS/Atom 链接，最多 12 条，内置 SSRF 防护。",
      placeholder: "https://example.com/feed.xml",
      default: "",
    },
    {
      key: "cacheTtlSeconds",
      kind: "number",
      label: "资讯缓存时长（秒）",
      description: "默认 600 秒（10 分钟），降低重复抓取开销。",
      default: 600,
      min: 60,
      max: 3600,
    },
  ],
  toolsets: TOOLSETS,
  uiViews: [
    {
      id: "preview",
      label: "资讯预览与源状态",
      description: "使用宿主统一组件包渲染的实时资讯流与源健康视图",
    },
  ],
  tools: [
    {
      name: "info_digest",
      toolset: "daily_digests",
      description:
        "从内置高质量资讯资料库一次聚合拉取近期热点速览（每日科技/AI 日报、Hacker News、Lobsters、HF Daily Papers、官方博客、CVE 安全情报与国际要闻）。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 25_000,
      inputSchema: {
        type: "object",
        properties: {
          category: {
            type: "string",
            enum: [
              "all",
              "daily_digests",
              "ai",
              "engineering",
              "papers",
              "official_blogs",
              "security",
              "world",
            ],
            default: "all",
          },
          timeRange: { type: "string", enum: ["24h", "7d", "30d"], default: "7d" },
          limit: { type: "integer", minimum: 3, maximum: 30, default: 10 },
          refresh: { type: "boolean", default: false },
        },
      },
    },
    {
      name: "info_search",
      toolset: "community",
      description: "按关键词在 Hacker News 与资讯源中检索技术讨论与新闻，不消耗付费搜索额度。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 20_000,
      inputSchema: {
        type: "object",
        required: ["query"],
        properties: {
          query: { type: "string", minLength: 2, maxLength: 200 },
          limit: { type: "integer", minimum: 1, maximum: 20, default: 8 },
        },
      },
    },
    {
      name: "wiki_lookup",
      toolset: "community",
      description: "查询维基百科权威定义与背景（默认优先中文，无匹配自动回退英文）。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 15_000,
      inputSchema: {
        type: "object",
        required: ["topic"],
        properties: {
          topic: { type: "string", minLength: 1, maxLength: 120 },
          lang: { type: "string", enum: ["auto", "zh", "en"], default: "auto" },
        },
      },
    },
  ],
};

const feedCache = new Map();
const inFlightFetches = new Map();

function loadCatalogSources(catalogDir) {
  const candidates = [
    catalogDir ? path.join(catalogDir, "feeds-catalog.json") : null,
    defaultCatalogPath,
  ].filter(Boolean);
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(parsed?.sources)) return parsed.sources;
    }
  }
  return [];
}

function parseCustomSources(raw) {
  if (typeof raw !== "string" || !raw.trim()) return [];
  return raw
    .split(/[\r\n,]+/)
    .map((line) => line.trim())
    .filter((line) => /^https:\/\//i.test(line))
    .slice(0, 12)
    .map((url, idx) => {
      let host = url;
      try {
        host = new URL(url).hostname;
      } catch {
        // Keep raw fallback.
      }
      return {
        id: `custom-${idx + 1}`,
        name: `自定义 · ${host}`,
        toolset: "engineering_blogs",
        category: "engineering",
        adapter: "rss",
        url,
        tags: ["custom"],
      };
    });
}

function allSources(host, context) {
  const built = loadCatalogSources(host.catalogDir);
  const custom = parseCustomSources(context?.config?.customRssUrls);
  return [...built, ...custom];
}

function activeToolsetSet(context) {
  if (Array.isArray(context?.enabledToolsets)) return new Set(context.enabledToolsets);
  return new Set(TOOLSETS.map((t) => t.id));
}

function parseAnthropicHtml(html, baseUrl, stripHtml) {
  const items = [];
  const seen = new Set();
  const re = /<a\s+[^>]*href=["'](\/(?:engineering|news)\/[a-z0-9-]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && items.length < 16) {
    const fullUrl = new URL(m[1], baseUrl).href;
    if (seen.has(fullUrl)) continue;
    const text = stripHtml(m[2]);
    if (!text || text.length < 8) continue;
    seen.add(fullUrl);
    const dateMatch = text.match(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},\s+20\d{2}\b/);
    const publishedAt = dateMatch ? new Date(`${dateMatch[0]} UTC`).toISOString() : null;
    items.push({
      id: `anthropic:${m[1]}`,
      source: "anthropic",
      sourceName: "Anthropic Engineering & News",
      category: "official_blogs",
      title: text.replace(dateMatch?.[0] ?? "", "").trim().slice(0, 180),
      url: fullUrl,
      summary: text.slice(0, 280),
      publishedAt,
      tags: ["ai", "anthropic", "official"],
    });
  }
  return items;
}

async function fetchSource(source, host, context, forceRefresh) {
  const ttlMs = Math.min(3600, Math.max(60, Number(context?.config?.cacheTtlSeconds ?? 600))) * 1000;
  const cached = feedCache.get(source.id);
  if (!forceRefresh && cached && cached.url === source.url && Date.now() - cached.fetchedAt < ttlMs) {
    return { status: "cached", items: cached.items };
  }
  const flightKey = `${source.id}:${source.url}`;
  if (!forceRefresh && inFlightFetches.has(flightKey)) {
    return inFlightFetches.get(flightKey);
  }
  const run = (async () => {
    const res = await host.http.fetchPublic(source.url, { timeoutMs: 10_000, signal: context?.signal });
    if (!res.ok) return { status: `error:${res.status}`, items: [] };
    let items = [];
    if (source.adapter === "hn") {
      const data = res.json();
      items = (data?.hits ?? []).slice(0, 12).map((hit) => ({
        id: `hn:${hit.objectID}`,
        source: source.id,
        sourceName: source.name,
        category: source.category,
        title: String(hit.title ?? ""),
        url: String(hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`),
        discussionUrl: `https://news.ycombinator.com/item?id=${hit.objectID}`,
        summary: host.text.stripHtml(String(hit.story_text ?? "")).slice(0, 240),
        score: typeof hit.points === "number" ? hit.points : undefined,
        comments: typeof hit.num_comments === "number" ? hit.num_comments : undefined,
        publishedAt: hit.created_at ?? null,
      }));
    } else if (source.adapter === "lobsters") {
      const rows = res.json();
      items = (Array.isArray(rows) ? rows : []).slice(0, 12).map((row) => ({
        id: `lobsters:${row.short_id ?? row.url}`,
        source: source.id,
        sourceName: source.name,
        category: source.category,
        title: String(row.title ?? ""),
        url: String(row.url || row.short_id_url || ""),
        discussionUrl: row.short_id_url ? String(row.short_id_url) : undefined,
        summary: host.text.stripHtml(String(row.description ?? "")).slice(0, 240),
        score: typeof row.score === "number" ? row.score : undefined,
        comments: typeof row.comment_count === "number" ? row.comment_count : undefined,
        publishedAt: row.created_at ?? null,
      }));
    } else if (source.adapter === "hf_papers") {
      const rows = res.json();
      items = (Array.isArray(rows) ? rows : []).slice(0, 12).map((row) => ({
        id: `hf:${row.paper?.id ?? row.title}`,
        source: source.id,
        sourceName: source.name,
        category: source.category,
        title: String(row.paper?.title ?? row.title ?? ""),
        url: `https://huggingface.co/papers/${row.paper?.id ?? ""}`,
        summary: host.text.stripHtml(String(row.paper?.summary ?? "")).slice(0, 280),
        score: typeof row.paper?.upvotes === "number" ? row.paper.upvotes : undefined,
        publishedAt: row.publishedAt ?? null,
      }));
    } else if (source.adapter === "cisa_kev") {
      const data = res.json();
      items = (data?.vulnerabilities ?? []).slice(0, 12).map((v) => ({
        id: `kev:${v.cveID}`,
        source: source.id,
        sourceName: source.name,
        category: source.category,
        title: `${v.cveID}: ${v.vulnerabilityName ?? ""}`,
        url: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
        summary: host.text.stripHtml(String(v.shortDescription ?? "")).slice(0, 280),
        publishedAt: v.dateAdded ?? null,
      }));
    } else if (source.adapter === "ghsa") {
      const rows = res.json();
      items = (Array.isArray(rows) ? rows : []).slice(0, 12).map((a) => ({
        id: `ghsa:${a.ghsa_id}`,
        source: source.id,
        sourceName: source.name,
        category: source.category,
        title: String(a.summary ?? a.ghsa_id ?? ""),
        url: String(a.html_url ?? ""),
        summary: host.text.stripHtml(String(a.description ?? "")).slice(0, 280),
        publishedAt: a.published_at ?? null,
      }));
    } else if (source.adapter === "anthropic_blog") {
      items = parseAnthropicHtml(res.text, source.url, host.text.stripHtml);
    } else if (source.adapter === "rss") {
      items = host.text.parseFeed(res.text, 15).map((item) => ({
        id: `${source.id}:${item.id}`,
        source: source.id,
        sourceName: source.name,
        category: source.category,
        title: item.title,
        url: item.url,
        summary: item.summary,
        publishedAt: item.publishedAt,
      }));
    }
    feedCache.set(source.id, { url: source.url, fetchedAt: Date.now(), items });
    return { status: `ok:${items.length}`, items };
  })();
  if (!forceRefresh) {
    inFlightFetches.set(flightKey, run);
  }
  try {
    return await run;
  } finally {
    if (inFlightFetches.get(flightKey) === run) {
      inFlightFetches.delete(flightKey);
    }
  }
}

function rangeCutoffMs(range) {
  const days = range === "24h" ? 1 : range === "30d" ? 30 : 7;
  return Date.now() - days * 86_400_000;
}

async function collectDigest(args, host, context) {
  const sources = allSources(host, context);
  const enabled = activeToolsetSet(context);
  const category = args.category ?? "all";
  const selected = sources
    .filter((s) => enabled.has(s.toolset))
    .filter((s) => (category === "all" ? s.category !== "world" : s.category === category))
    .slice(0, 12);

  const sourceStatus = {};
  const settled = await Promise.allSettled(
    selected.map(async (src) => {
      try {
        const res = await fetchSource(src, host, context, Boolean(args.refresh));
        sourceStatus[src.id] = res.status;
        return res.items;
      } catch (err) {
        sourceStatus[src.id] = `error:${err instanceof Error ? err.message : "failed"}`;
        return [];
      }
    }),
  );

  const cutoff = rangeCutoffMs(args.timeRange ?? "7d");
  const seenUrls = new Set();
  const rawItems = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const items = rawItems
    .filter((item) => {
      if (!item.url || seenUrls.has(item.url)) return false;
      seenUrls.add(item.url);
      if (item.publishedAt) {
        const ts = Date.parse(item.publishedAt);
        if (Number.isFinite(ts) && ts < cutoff) return false;
      }
      return true;
    })
    .sort((a, b) => (Date.parse(b.publishedAt ?? "") || 0) - (Date.parse(a.publishedAt ?? "") || 0));

  return {
    sources,
    enabled,
    sourceStatus,
    totalCollected: rawItems.length,
    items: items.slice(0, args.limit ?? 12),
  };
}

async function wikiSummary(topic, lang, host, signal) {
  const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic)}`;
  const res = await host.http.fetchPublic(url, { timeoutMs: 10_000, signal });
  if (!res.ok) return null;
  const data = res.json();
  if (!data?.extract) return null;
  return {
    title: String(data.title ?? topic),
    url: String(data.content_urls?.desktop?.page ?? url),
    snippet: host.text.stripHtml(String(data.extract)).slice(0, 1200),
    lang,
  };
}

export async function check(host, context) {
  const sources = allSources(host, context);
  const enabled = activeToolsetSet(context);
  const activeCount = sources.filter((s) => enabled.has(s.toolset)).length;
  return {
    status: activeCount > 0 ? "ok" : "unavailable",
    summary: activeCount > 0 ? `已启用 ${activeCount} / ${sources.length} 个公开资讯源` : "未启用任何资讯源分组",
  };
}

export async function call(toolName, args, host, context) {
  const signal = context?.signal;
  if (toolName === "wiki_lookup") {
    const langs = args.lang === "en" ? ["en"] : args.lang === "zh" ? ["zh"] : ["zh", "en"];
    for (const lang of langs) {
      const hit = await wikiSummary(args.topic, lang, host, signal);
      if (hit) {
        return {
          text: `${hit.title} (${hit.lang}): ${hit.snippet}\nSource: ${hit.url}`,
          sources: [{ url: hit.url, title: hit.title, snippet: hit.snippet.slice(0, 300) }],
          data: hit,
        };
      }
    }
    return { text: `未在维基百科找到「${args.topic}」相关词条。`, sources: [] };
  }

  if (toolName === "info_search") {
    const limit = args.limit ?? 8;
    const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(args.query)}&hitsPerPage=${limit}`;
    const res = await host.http.fetchPublic(url, { timeoutMs: 10_000, signal });
    if (!res.ok) return { text: `检索失败（HTTP ${res.status}）`, sources: [] };
    const data = res.json();
    const hits = (data?.hits ?? []).slice(0, limit).map((hit) => ({
      title: String(hit.title ?? hit.story_title ?? ""),
      url: String(hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`),
      snippet: host.text.stripHtml(String(hit.story_text ?? hit.comment_text ?? "")).slice(0, 260),
    }));
    const text = hits.length
      ? hits.map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}`).join("\n")
      : `未检索到与「${args.query}」相关的条目。`;
    return { text, sources: hits, data: hits };
  }

  if (toolName === "info_digest") {
    const digest = await collectDigest(args, host, context);
    const text = digest.items.length
      ? digest.items
          .map(
            (item, i) =>
              `${i + 1}. [${item.sourceName}] ${item.title}\n   ${item.url}${item.summary ? `\n   ${item.summary}` : ""}`,
          )
          .join("\n")
      : "暂无可返回的资讯条目。";
    return {
      text,
      sources: digest.items.map((i) => ({ url: i.url, title: i.title, snippet: i.summary })),
      data: digest.items,
    };
  }

  throw new Error(`Unsupported info-feeds tool: ${toolName}`);
}

/**
 * Renders the live feeds preview declaratively using the Host UI Component Kit.
 * Zero custom CSS or theme code lives in this plugin.
 */
export async function renderView(viewId, request, host, context) {
  if (viewId !== "preview") {
    throw new Error(`Unsupported viewId: ${viewId}`);
  }
  const prevState = request?.state ?? {};
  const viewTab = prevState.viewTab === "sources" ? "sources" : "items";
  const category = CATEGORY_TABS.some((t) => t.value === prevState.category)
    ? String(prevState.category)
    : "all";
  const timeRange = TIME_TABS.some((t) => t.value === prevState.timeRange)
    ? String(prevState.timeRange)
    : "7d";
  const refresh = request?.action?.id === "refresh";

  const digest = await collectDigest(
    { category, timeRange, limit: 24, refresh },
    host,
    context,
  );
  const nextState = { viewTab, category, timeRange };

  const headerActions = [
    {
      type: "tabs",
      label: "资讯视图",
      stateKey: "viewTab",
      value: viewTab,
      options: [
        { value: "items", label: "资讯流" },
        { value: "sources", label: `已接入源 (${digest.sources.length})` },
      ],
    },
    {
      type: "button",
      label: "刷新",
      variant: "ghost",
      action: { id: "refresh" },
    },
  ];

  const children = [];
  if (viewTab === "sources") {
    const grouped = new Map();
    for (const src of digest.sources) {
      const list = grouped.get(src.toolset) ?? [];
      list.push(src);
      grouped.set(src.toolset, list);
    }
    const labelMap = new Map(TOOLSETS.map((t) => [t.id, t.label.split("（")[0]]));
    for (const [toolset, list] of grouped.entries()) {
      children.push({
        type: "pills",
        title: `${labelMap.get(toolset) ?? toolset} · ${list.length} 个`,
        items: list.map((src) => {
          const st = digest.sourceStatus[src.id];
          const cached = feedCache.get(src.id);
          const isErr = Boolean(st?.startsWith("error"));
          const on = digest.enabled.has(src.toolset);
          return {
            id: src.id,
            label: src.name,
            href: src.url,
            disabled: !on,
            badge: cached ? String(cached.items.length) : on ? undefined : "未启用",
            tone: !on ? "neutral" : isErr ? "warning" : st ? "success" : "neutral",
            title: st ? `${src.name} (${st})` : src.url,
          };
        }),
      });
    }
  } else {
    children.push({
      type: "row",
      justify: "between",
      children: [
        {
          type: "tabs",
          label: "资讯分类",
          stateKey: "category",
          value: category,
          options: CATEGORY_TABS,
        },
        {
          type: "tabs",
          label: "时间范围",
          stateKey: "timeRange",
          value: timeRange,
          options: TIME_TABS,
        },
      ],
    });
    if (!digest.items.length) {
      children.push({
        type: "empty",
        title: "暂无匹配资讯",
        description: "可切换分类、放宽时间范围或点击刷新。",
      });
    } else {
      children.push({
        type: "grid",
        columns: "auto",
        children: digest.items.map((item) => ({
          type: "card",
          children: [
            {
              type: "row",
              justify: "between",
              children: [
                {
                  type: "row",
                  children: [
                    { type: "badge", text: item.sourceName, tone: "neutral" },
                    ...(typeof item.score === "number" && item.score > 0
                      ? [{ type: "text", text: `▲ ${item.score}`, tone: "muted" }]
                      : []),
                  ],
                },
                { type: "link", label: "原文", href: item.url },
              ],
            },
            { type: "heading", level: 4, text: item.title },
            ...(item.summary ? [{ type: "text", text: item.summary, tone: "muted", clamp: 3 }] : []),
            {
              type: "row",
              justify: "between",
              children: [
                ...(item.publishedAt
                  ? [{ type: "text", text: item.publishedAt.slice(0, 10), tone: "muted" }]
                  : [{ type: "text", text: "", tone: "muted" }]),
                ...(item.discussionUrl && item.discussionUrl !== item.url
                  ? [{ type: "link", label: "社区讨论", href: item.discussionUrl }]
                  : []),
              ],
            },
          ],
        })),
      });
    }
  }

  return {
    viewId,
    title: "资讯预览与源状态",
    state: nextState,
    nodes: [
      {
        type: "section",
        title: "资讯预览与源状态",
        description: "由 info-feeds 扩展插件通过宿主组件包渲染，零重复主题代码。",
        actions: headerActions,
        children,
      },
    ],
  };
}
