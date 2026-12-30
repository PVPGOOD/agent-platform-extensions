export const manifest = {
  schemaVersion: 1,
  id: "docs-llms",
  name: "官方文档 llms.txt 极速检索（内置只读）",
  navLabel: "官方 Docs",
  icon: "globe",
  description:
    "免 API Key 自动探测技术文档站点的 /llms.txt 或 /llms-full.txt 索引，按关键词定位并一次并发读取最匹配的官方 Markdown 文档章节（无 llms.txt 时自动回退文档站导航链接）。",
  category: "research",
  defaultEnabled: true,
  defaultAssignAgents: ["chat.main", "worker.fast", "worker.heavy"],
  secretSlots: [],
  tools: [
    {
      name: "docs_llms_lookup",
      description:
        "面向现代技术文档站（Hono / Fastify / Cloudflare / Anthropic / OpenAI / Vite / Next.js / Drizzle 等）优先通过 /llms.txt 快速检索目录并一次并发拉取最匹配的 1–3 篇官方原文章节，比泛搜+抓 HTML 更干净省 Token。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 25_000,
      inputSchema: {
        type: "object",
        required: ["site"],
        properties: {
          site: {
            type: "string",
            minLength: 4,
            maxLength: 500,
            description: "文档站点根地址或子路径，如 https://hono.dev 或 https://docs.anthropic.com",
          },
          query: {
            type: "string",
            maxLength: 160,
            description: "按主题/API/模块筛选最相关文档章节的关键词（可选）",
          },
          fetchTopPages: {
            type: "integer",
            minimum: 0,
            maximum: 3,
            default: 2,
          },
          maxCharsPerPage: {
            type: "integer",
            minimum: 600,
            maximum: 8000,
            default: 3200,
          },
        },
      },
    },
  ],
};

const INDEX_CACHE_TTL_MS = 10 * 60_000;
const indexCache = new Map();

function normalizeSiteUrl(raw) {
  const trimmed = String(raw ?? "").trim();
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withProto);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("仅支持 http(s) 官方文档地址");
  }
  parsed.hash = "";
  return parsed;
}

function tokenize(query) {
  if (!query) return [];
  return String(query)
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fa5._/-]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function parseLlmsIndex(markdown, baseUrl) {
  const entries = [];
  const seen = new Set();
  const linkRe = /\[([^\]]{1,160})\]\((https?:\/\/[^)\s]+|\/[^)\s]+)\)(?:[ \t]*[:：\-–—][ \t]*([^\n[\]]{1,220}))?/g;
  let m;
  while ((m = linkRe.exec(markdown))) {
    const title = m[1].trim();
    let url;
    try {
      url = new URL(m[2].trim(), baseUrl).href;
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    entries.push({
      title,
      url,
      description: (m[3] ?? "").trim(),
    });
  }
  return entries;
}

function scoreEntry(entry, tokens) {
  if (!tokens.length) return 1;
  const hayTitle = entry.title.toLowerCase();
  const hayUrl = entry.url.toLowerCase();
  const hayDesc = entry.description.toLowerCase();
  let score = 0;
  for (const tok of tokens) {
    if (hayTitle.includes(tok)) score += 5;
    if (hayUrl.includes(tok)) score += 4;
    if (hayDesc.includes(tok)) score += 2;
  }
  return score;
}

function sliceAroundFocus(text, maxChars, query, host) {
  if (query && host?.text?.findFocus) {
    const hit = host.text.findFocus(text, query);
    if (hit) {
      const start = Math.max(0, hit.index - Math.floor(maxChars / 4));
      const end = Math.min(text.length, start + maxChars);
      return `${start > 0 ? "...(truncated)\n" : ""}${text.slice(start, end)}${end < text.length ? "\n...(truncated)" : ""}`;
    }
  }
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n...(truncated)` : text;
}

async function discoverLlmsIndex(siteUrl, host, signal) {
  const candidates = [];
  const pathPrefix = siteUrl.pathname.replace(/\/+$/, "");
  if (pathPrefix && pathPrefix !== "/") {
    candidates.push(`${siteUrl.origin}${pathPrefix}/llms.txt`);
  }
  candidates.push(`${siteUrl.origin}/llms.txt`);
  candidates.push(`${siteUrl.origin}/docs/llms.txt`);

  const uniqueCandidates = [...new Set(candidates)];
  const cacheKey = uniqueCandidates[0];
  const hit = indexCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  for (const candidate of uniqueCandidates) {
    try {
      const res = await host.http.fetchPublic(candidate, {
        timeoutMs: 8_000,
        maxBytes: 1024 * 1024,
        signal,
      });
      if (!res.ok) continue;
      const ct = (res.headers["content-type"] ?? "").toLowerCase();
      if (ct.includes("html") && !res.text.includes("](")) continue;
      const entries = parseLlmsIndex(res.text, res.url);
      if (entries.length > 0 || res.text.trim().length > 80) {
        const result = { found: true, indexUrl: res.url, rawText: res.text, entries };
        indexCache.set(cacheKey, { value: result, expiresAt: Date.now() + INDEX_CACHE_TTL_MS });
        return result;
      }
    } catch {
      // Try next candidate.
    }
  }
  const miss = { found: false, indexUrl: null, rawText: "", entries: [] };
  indexCache.set(cacheKey, { value: miss, expiresAt: Date.now() + 2 * 60_000 });
  return miss;
}

async function fetchDocPage(url, query, maxChars, host, signal) {
  const res = await host.http.fetchPublic(url, {
    timeoutMs: 12_000,
    maxBytes: 1.5 * 1024 * 1024,
    signal,
  });
  if (!res.ok) return { url, ok: false, error: `HTTP ${res.status}` };
  const ct = (res.headers["content-type"] ?? "").toLowerCase();
  let title = url;
  let content = "";
  if (ct.includes("html") || ct.includes("xhtml")) {
    const extracted = await host.text.extractReadableHtml(res.text, res.url);
    title = extracted.title || url;
    content = extracted.content;
  } else {
    content = host.text.sanitizeMarkdown ? host.text.sanitizeMarkdown(res.text) : res.text;
    const h1 = /^#\s+(.+)$/m.exec(content);
    if (h1) title = h1[1].trim();
  }
  return {
    url: res.url,
    ok: true,
    title,
    content: sliceAroundFocus(content, maxChars, query, host),
  };
}

export async function check() {
  return { status: "ok", summary: "官方文档 llms.txt 检索就绪（免 API Key）" };
}

export async function call(toolName, args, host, context) {
  if (toolName !== "docs_llms_lookup") {
    throw new Error(`Unsupported docs-llms tool: ${toolName}`);
  }
  const signal = context?.signal;
  const siteUrl = normalizeSiteUrl(args.site);
  const query = typeof args.query === "string" && args.query.trim() ? args.query.trim() : "";
  const fetchTopPages = Math.max(0, Math.min(3, Number(args.fetchTopPages ?? 2)));
  const maxCharsPerPage = Math.max(600, Math.min(8000, Number(args.maxCharsPerPage ?? 3200)));
  const tokens = tokenize(query);

  const index = await discoverLlmsIndex(siteUrl, host, signal);

  if (!index.found) {
    // Graceful single-call fallback: inspect the target site HTML and return matched docs links.
    const pageRes = await host.http.fetchPublic(siteUrl.href, {
      timeoutMs: 12_000,
      maxBytes: 1.5 * 1024 * 1024,
      signal,
    });
    if (!pageRes.ok) {
      return {
        text: `未找到 ${siteUrl.origin}/llms.txt，且访问 ${siteUrl.href} 失败（HTTP ${pageRes.status}）`,
        sources: [],
        data: { foundLlmsTxt: false, error: `HTTP ${pageRes.status}` },
      };
    }
    const links = query
      ? host.text.docsLinks(pageRes.text, pageRes.url, query).slice(0, 12)
      : (await host.text.extractReadableHtml(pageRes.text, pageRes.url, { includeLinks: true })).links
          .slice(0, 12)
          .map((l) => ({ url: l.url, title: l.text || l.url }));

    const fetched =
      fetchTopPages > 0 && links.length > 0
        ? await Promise.all(
            links.slice(0, Math.min(fetchTopPages, 2)).map((l) =>
              fetchDocPage(l.url, query, maxCharsPerPage, host, signal).catch((err) => ({
                url: l.url,
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              })),
            ),
          )
        : [];
    const okPages = fetched.filter((p) => p.ok);
    const lines = [
      `站点 ${siteUrl.origin} 未提供 /llms.txt，已回退官方页面链接检索（命中 ${links.length} 条）：`,
      ...links.map((l) => `- ${l.title}: ${l.url}`),
      ...okPages.map((p) => `\n=== ${p.title} (${p.url}) ===\n${p.content}`),
    ];
    return {
      text: lines.join("\n"),
      sources: [
        { url: pageRes.url, title: siteUrl.hostname },
        ...okPages.map((p) => ({ url: p.url, title: p.title })),
      ],
      data: { foundLlmsTxt: false, matchedLinks: links, pages: fetched },
    };
  }

  const ranked = index.entries
    .map((entry) => ({ entry, score: scoreEntry(entry, tokens) }))
    .filter((item) => !tokens.length || item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.entry);

  const selectedLinks = (ranked.length ? ranked : index.entries).slice(0, 15);
  const pagesToFetch = selectedLinks.slice(0, fetchTopPages);
  const fetchedPages =
    pagesToFetch.length > 0
      ? await Promise.all(
          pagesToFetch.map((item) =>
            fetchDocPage(item.url, query, maxCharsPerPage, host, signal).catch((err) => ({
              url: item.url,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            })),
          ),
        )
      : [];

  const okPages = fetchedPages.filter((p) => p.ok);
  const textParts = [
    `已读取官方索引 ${index.indexUrl}（共 ${index.entries.length} 篇，展示相关 ${selectedLinks.length} 篇）：`,
    ...selectedLinks.map((e) => `- ${e.title}: ${e.url}${e.description ? ` — ${e.description}` : ""}`),
  ];
  if (!index.entries.length && index.rawText) {
    textParts.push("", sliceAroundFocus(index.rawText, maxCharsPerPage, query, host));
  }
  for (const page of okPages) {
    textParts.push(`\n=== ${page.title} (${page.url}) ===\n${page.content}`);
  }

  return {
    text: textParts.join("\n"),
    sources: [
      { url: index.indexUrl, title: `${siteUrl.hostname} llms.txt` },
      ...okPages.map((p) => ({ url: p.url, title: p.title })),
    ],
    data: {
      foundLlmsTxt: true,
      indexUrl: index.indexUrl,
      totalEntries: index.entries.length,
      matchedEntries: selectedLinks,
      pages: fetchedPages.map((p) => ({
        url: p.url,
        ok: p.ok,
        ...(p.ok ? { title: p.title } : { error: p.error }),
      })),
    },
  };
}
