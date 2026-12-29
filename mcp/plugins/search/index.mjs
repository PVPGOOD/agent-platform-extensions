export const manifest = {
  schemaVersion: 1,
  id: "search",
  name: "混合联网搜索（Exa + Tavily + 免费公开源）",
  navLabel: "联网搜索",
  icon: "search",
  description:
    "并行交叉检索 Exa、Tavily 与免费公开源（Bing / Google News / HN / Wikipedia / arXiv），自动去重融合与多密钥轮换；密钥由宿主 CredentialVault 加密托管。",
  category: "research",
  defaultEnabled: true,
  secretSlots: [
    {
      slot: "search.exa",
      label: "Exa API Key（支持逗号分隔多把轮换）",
      allowedOrigins: ["https://api.exa.ai"],
      headerName: "x-api-key",
      headerPrefix: "",
      multiple: true,
      maxItems: 5,
    },
    {
      slot: "search.tavily",
      label: "Tavily API Key（支持逗号分隔多把轮换）",
      allowedOrigins: ["https://api.tavily.com"],
      headerName: "Authorization",
      headerPrefix: "Bearer ",
      multiple: true,
      maxItems: 5,
    },
  ],
  tools: [
    {
      name: "web_search",
      description:
        "用付费和免费公开来源并发交叉检索，返回去重后的摘要、日期、跨源命中数和出处。先用 standard；需要深摘录时用 deep；已有明确原文入口直接 web_fetch。不要传会话隐私或密钥。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 16_000,
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", minLength: 2, maxLength: 400 },
          q: { type: "string", minLength: 2, maxLength: 400 },
          provider: { type: "string", enum: ["auto", "exa", "tavily"], default: "auto" },
          limit: { type: "integer", minimum: 1, maximum: 12 },
          maxResults: { type: "integer", minimum: 1, maximum: 12 },
          scope: {
            type: "string",
            enum: ["concept", "docs", "news", "publication", "finance", "general"],
          },
          topic: {
            type: "string",
            enum: ["general", "news", "finance", "publication"],
          },
          timeRange: {
            type: "string",
            enum: ["24h", "7d", "14d", "30d", "90d", "1y", "2y", "custom"],
          },
          startDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
          endDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
          domains: { type: "array", maxItems: 10, items: { type: "string" } },
          depth: {
            type: "string",
            enum: ["quick", "standard", "deep", "basic", "advanced"],
            default: "standard",
          },
        },
      },
    },
  ],
};

const AUTHORITATIVE_NEWS_HOST =
  /(?:^|\.)(?:reuters\.com|apnews\.com|bbc\.(?:com|co\.uk)|zaobao\.com\.sg|aljazeera\.com|channelnewsasia\.com|theguardian\.com|nhk\.or\.jp|dw\.com|bloomberg\.com|ft\.com|economist\.com|thejakartapost\.com|straitstimes\.com|nikkei\.com|xinhuanet\.com|news\.cn|caixin\.com|thepaper\.cn|un\.org|who\.int|gov\.[a-z]{2}|go\.[a-z]{2}|gov)$/i;
const LOW_SIGNAL_NEWS_HOST =
  /(?:^|\.)(?:sohu\.com|baijiahao\.baidu\.com|10jqka\.com\.cn|eastmoney\.com|sina\.com\.cn|163\.com|qq\.com)$/i;

function shanghaiToday() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function shiftDateDays(isoDate, days) {
  const ms = Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function resolveFilters(args) {
  const scope = args.scope ?? args.topic ?? "general";
  const topic =
    scope === "news" || scope === "finance" || scope === "publication" ? scope : "general";
  const timeRange = args.timeRange ?? null;
  if (timeRange && timeRange !== "custom") {
    const daysMap = { "24h": 1, "7d": 7, "14d": 14, "30d": 30, "90d": 90, "1y": 365, "2y": 730 };
    const today = shanghaiToday();
    return {
      scope,
      topic,
      timeRange,
      startDate: args.startDate ?? shiftDateDays(today, -daysMap[timeRange]),
      endDate: args.endDate ?? today,
    };
  }
  return {
    scope,
    topic,
    timeRange,
    startDate: args.startDate,
    endDate: args.endDate,
  };
}

function normalizeUrl(rawUrl) {
  let candidate = String(rawUrl ?? "").trim();
  if (!candidate || !URL.canParse(candidate)) return null;
  let parsed = new URL(candidate);
  if (
    parsed.hostname.endsWith("bing.com") &&
    parsed.pathname.toLowerCase().includes("/news/apiclick")
  ) {
    const unwrapped = parsed.searchParams.get("url");
    if (unwrapped && URL.canParse(unwrapped)) {
      candidate = unwrapped;
      parsed = new URL(candidate);
    }
  }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    return null;
  }
  parsed.hash = "";
  for (const param of [...parsed.searchParams.keys()]) {
    if (/^(utm_.+|gclid|fbclid)$/i.test(param)) parsed.searchParams.delete(param);
  }
  parsed.searchParams.sort();
  if (parsed.pathname !== "/") parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  return parsed.href;
}

function normalizeDomains(domains) {
  if (!Array.isArray(domains)) return [];
  return domains
    .map((d) => String(d ?? "").trim().toLowerCase())
    .filter((d) => /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/.test(d))
    .slice(0, 10);
}

function matchesDomains(urlHref, domains) {
  if (!domains.length) return true;
  try {
    const host = new URL(urlHref).hostname.toLowerCase();
    return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function withinDateWindow(publishedAt, startDate, endDate) {
  if (!publishedAt) return true;
  if (startDate && publishedAt < startDate) return false;
  if (endDate && publishedAt > endDate) return false;
  return true;
}

function newsAuthorityAdjustment(url, topic) {
  if (topic !== "news") return 0;
  try {
    const host = new URL(url).hostname;
    if (AUTHORITATIVE_NEWS_HOST.test(host)) return 0.06;
    if (LOW_SIGNAL_NEWS_HOST.test(host)) return -0.08;
  } catch {
    // Ignore malformed URL.
  }
  return 0;
}

function parseIsoDate(raw) {
  if (!raw) return null;
  const ts = Date.parse(String(raw));
  return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : null;
}

function parseBingRss(xml, limit, host, { startDate, endDate, domains }) {
  const hits = [];
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    if (hits.length >= limit) break;
    const block = match[1] ?? "";
    const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
    const rawLink = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1];
    const rawDesc = block.match(/<description>([\s\S]*?)<\/description>/i)?.[1];
    const rawPubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1];
    const rawSource = block.match(/<News:Source>([\s\S]*?)<\/News:Source>/i)?.[1];
    const title = rawTitle ? host.text.stripHtml(rawTitle) : "";
    const url = rawLink ? normalizeUrl(host.text.stripHtml(rawLink)) : null;
    if (!title || !url || !matchesDomains(url, domains)) continue;
    const publishedAt = rawPubDate ? parseIsoDate(host.text.stripHtml(rawPubDate)) : null;
    if (!withinDateWindow(publishedAt, startDate, endDate)) continue;
    const desc = rawDesc ? host.text.stripHtml(rawDesc) : "";
    const source = rawSource ? host.text.stripHtml(rawSource) : "";
    const snippet = [source ? `来源：${source}` : "", desc || title]
      .filter(Boolean)
      .join(" · ")
      .slice(0, 900);
    hits.push({ url, title: title.slice(0, 160), snippet, publishedAt });
  }
  return hits;
}

function parseGoogleNewsRss(xml, limit, host, { startDate, endDate }) {
  const hits = [];
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    if (hits.length >= limit) break;
    const block = match[1] ?? "";
    const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
    const rawLink = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1];
    const rawPubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1];
    const rawSource = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1];
    const title = rawTitle ? host.text.stripHtml(rawTitle) : "";
    const url = rawLink ? normalizeUrl(host.text.stripHtml(rawLink)) : null;
    if (!title || !url) continue;
    const publishedAt = rawPubDate ? parseIsoDate(host.text.stripHtml(rawPubDate)) : null;
    if (!withinDateWindow(publishedAt, startDate, endDate)) continue;
    const source = rawSource ? host.text.stripHtml(rawSource) : "";
    hits.push({
      url,
      title: title.slice(0, 160),
      snippet: (source ? `来源：${source} | ${title}` : title).slice(0, 500),
      publishedAt,
    });
  }
  return hits;
}

function parseHnAlgolia(payload, limit, host, { startDate, endDate, domains }) {
  const rawHits = Array.isArray(payload?.hits) ? payload.hits : [];
  const hits = [];
  for (const rec of rawHits) {
    if (hits.length >= limit) break;
    if (!rec || typeof rec !== "object") continue;
    const objectId = typeof rec.objectID === "string" ? rec.objectID : "";
    const storyUrl =
      typeof rec.url === "string" && rec.url.trim()
        ? rec.url.trim()
        : typeof rec.story_url === "string" && rec.story_url.trim()
          ? rec.story_url.trim()
          : objectId
            ? `https://news.ycombinator.com/item?id=${objectId}`
            : "";
    const url = normalizeUrl(storyUrl);
    if (!url || !matchesDomains(url, domains)) continue;
    const publishedAt = parseIsoDate(rec.created_at);
    if (!withinDateWindow(publishedAt, startDate, endDate)) continue;
    const title = String(rec.title ?? rec.story_title ?? "").trim();
    const comment = typeof rec.comment_text === "string" ? host.text.stripHtml(rec.comment_text) : "";
    const storyText = typeof rec.story_text === "string" ? host.text.stripHtml(rec.story_text) : "";
    const points = typeof rec.points === "number" ? `${rec.points} pts` : "";
    const comments = typeof rec.num_comments === "number" ? `${rec.num_comments} comments` : "";
    const meta = [points, comments].filter(Boolean).join(" · ");
    const body = comment || storyText || title;
    if (!title && !body) continue;
    hits.push({
      url,
      title: (title || body).slice(0, 160),
      snippet: [meta ? `HN (${meta})` : "Hacker News", body].filter(Boolean).join(" · ").slice(0, 900),
      publishedAt,
    });
  }
  return hits;
}

function parseWikipediaSearch(payload, lang, limit, host) {
  const results = Array.isArray(payload?.query?.search) ? payload.query.search : [];
  const hits = [];
  for (const rec of results) {
    if (hits.length >= limit) break;
    const title = typeof rec?.title === "string" ? rec.title.trim() : "";
    if (!title) continue;
    const snippet = typeof rec.snippet === "string" ? host.text.stripHtml(rec.snippet) : title;
    hits.push({
      url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
      title: `${title} - Wikipedia`.slice(0, 160),
      snippet: snippet.slice(0, 900),
      publishedAt: parseIsoDate(rec.timestamp),
    });
  }
  return hits;
}

function parseArxivAtom(xml, limit, host, { startDate, endDate }) {
  const hits = [];
  for (const match of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)) {
    if (hits.length >= limit) break;
    const block = match[1] ?? "";
    const rawId = block.match(/<id>([\s\S]*?)<\/id>/i)?.[1];
    const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
    const rawSummary = block.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1];
    const rawPublished = block.match(/<published>([\s\S]*?)<\/published>/i)?.[1];
    const url = rawId ? normalizeUrl(host.text.stripHtml(rawId)) : null;
    const title = rawTitle ? host.text.stripHtml(rawTitle) : "";
    if (!url || !title) continue;
    const publishedAt = rawPublished ? parseIsoDate(host.text.stripHtml(rawPublished)) : null;
    if (!withinDateWindow(publishedAt, startDate, endDate)) continue;
    const summary = rawSummary ? host.text.stripHtml(rawSummary) : title;
    hits.push({
      url,
      title: title.slice(0, 160),
      snippet: `arXiv · ${summary}`.slice(0, 900),
      publishedAt,
    });
  }
  return hits;
}

function classifyHttpStatus(status) {
  if (status === 401 || status === 403) return "auth";
  if ([402, 429, 432, 433].includes(status)) return "limited";
  return "unavailable";
}

async function searchPaidProvider(id, args, filters, domains, limit, host, signal) {
  const slot = id === "exa" ? "search.exa" : "search.tavily";
  if (!host.vault.hasSecret(slot)) return { status: "not_configured", hits: [] };
  const isDeep = args.depth === "deep" || args.depth === "advanced";
  const { topic, startDate, endDate } = filters;
  const payload =
    id === "exa"
      ? {
          query: args.query,
          type: "auto",
          numResults: limit,
          contents: isDeep
            ? {
                highlights: { numSentences: 4, highlightsPerUrl: 3 },
                text: { maxCharacters: 1600 },
              }
            : { highlights: { numSentences: 3, highlightsPerUrl: 2 }, text: { maxCharacters: 800 } },
          ...(topic === "news" || topic === "publication" ? { category: topic } : {}),
          ...(startDate ? { startPublishedDate: `${startDate}T00:00:00.000Z` } : {}),
          ...(endDate ? { endPublishedDate: `${endDate}T23:59:59.999Z` } : {}),
          ...(domains.length ? { includeDomains: domains } : {}),
        }
      : {
          query: args.query,
          search_depth: isDeep ? "advanced" : "basic",
          max_results: limit,
          include_answer: false,
          include_published_date: true,
          ...(isDeep ? { chunks_per_source: 3 } : {}),
          ...(topic === "news" || topic === "finance" ? { topic } : {}),
          ...(startDate ? { start_date: startDate } : {}),
          ...(endDate ? { end_date: endDate } : {}),
          ...(domains.length ? { include_domains: domains } : {}),
        };
  try {
    const res = await host.vault.fetchWithSecret(
      slot,
      id === "exa" ? "https://api.exa.ai/search" : "https://api.tavily.com/search",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        timeoutMs: isDeep ? 11_000 : 9_000,
        maxBytes: 512 * 1024,
        signal,
      },
    );
    if (!res.ok) return { status: classifyHttpStatus(res.status), hits: [] };
    const data = res.json();
    const snippetLimit = isDeep ? 1400 : 900;
    const hits = [];
    for (const raw of (data?.results ?? []).slice(0, limit)) {
      const url = normalizeUrl(raw?.url);
      if (!url || !matchesDomains(url, domains)) continue;
      const publishedAt = parseIsoDate(raw?.publishedDate ?? raw?.published_date);
      if (!withinDateWindow(publishedAt, startDate, endDate)) continue;
      const primary =
        Array.isArray(raw?.highlights) && raw.highlights.length
          ? raw.highlights.join(" … ")
          : String(raw?.content ?? "");
      const text = typeof raw?.text === "string" ? raw.text : "";
      const rawSnippet =
        isDeep && text && primary.length < 700
          ? [primary, text].filter(Boolean).join("\n")
          : primary || text;
      hits.push({
        url,
        title: host.text.stripHtml(String(raw?.title || new URL(url).hostname)).slice(0, 160),
        snippet: host.text.stripHtml(rawSnippet).slice(0, snippetLimit),
        publishedAt,
      });
    }
    return { status: "ok", hits };
  } catch (err) {
    if (signal?.aborted) throw err;
    return { status: "unavailable", hits: [] };
  }
}

async function searchFreeSource(kind, args, filters, domains, limit, host, signal) {
  const { timeRange, startDate, endDate } = filters;
  try {
    if (kind === "bing_web") {
      const domainFilter = domains.length ? ` (${domains.map((d) => `site:${d}`).join(" OR ")})` : "";
      const url = `https://www.bing.com/search?q=${encodeURIComponent(`${args.query}${domainFilter}`)}&format=rss`;
      const res = await host.http.fetchPublic(url, {
        headers: { Accept: "application/rss+xml, application/xml, text/xml" },
        timeoutMs: 5_000,
        maxBytes: 512 * 1024,
        signal,
      });
      if (!res.ok) return { status: "unavailable", hits: [] };
      const hits = parseBingRss(res.text, limit, host, { startDate, endDate, domains });
      return hits.length ? { status: "ok", hits } : { status: "unavailable", hits: [] };
    }
    if (kind === "bing_news") {
      const url = `https://www.bing.com/news/search?q=${encodeURIComponent(args.query)}&format=rss`;
      const res = await host.http.fetchPublic(url, {
        headers: { Accept: "application/rss+xml, application/xml, text/xml" },
        timeoutMs: 5_000,
        maxBytes: 512 * 1024,
        signal,
      });
      if (!res.ok) return { status: "unavailable", hits: [] };
      const hits = parseBingRss(res.text, limit, host, { startDate, endDate, domains: [] });
      return hits.length ? { status: "ok", hits } : { status: "unavailable", hits: [] };
    }
    if (kind === "google_news") {
      const whenToken =
        timeRange === "24h"
          ? " when:1d"
          : ["7d", "14d", "30d", "90d", "1y"].includes(timeRange)
            ? ` when:${timeRange}`
            : "";
      const hasCjk = /[\u4e00-\u9fff]/.test(args.query);
      const locale = hasCjk ? "hl=zh-CN&gl=CN&ceid=CN:zh-Hans" : "hl=en-US&gl=US&ceid=US:en";
      const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`${args.query}${whenToken}`)}&${locale}`;
      const res = await host.http.fetchPublic(url, {
        headers: { Accept: "application/rss+xml, application/xml, text/xml" },
        timeoutMs: 5_000,
        maxBytes: 512 * 1024,
        signal,
      });
      if (!res.ok) return { status: "unavailable", hits: [] };
      const hits = parseGoogleNewsRss(res.text, limit, host, { startDate, endDate });
      return hits.length ? { status: "ok", hits } : { status: "unavailable", hits: [] };
    }
    if (kind === "hn_algolia") {
      const endpoint = startDate ? "search_by_date" : "search";
      const numericFilters = [];
      if (startDate) {
        const sec = Math.floor(Date.parse(`${startDate}T00:00:00Z`) / 1000);
        if (Number.isFinite(sec)) numericFilters.push(`created_at_i>=${sec}`);
      }
      if (endDate) {
        const sec = Math.floor(Date.parse(`${endDate}T23:59:59Z`) / 1000);
        if (Number.isFinite(sec)) numericFilters.push(`created_at_i<=${sec}`);
      }
      const p = new URLSearchParams({
        query: args.query,
        tags: "(story,comment)",
        hitsPerPage: String(Math.min(10, limit + 2)),
      });
      if (numericFilters.length) p.set("numericFilters", numericFilters.join(","));
      const res = await host.http.fetchPublic(`https://hn.algolia.com/api/v1/${endpoint}?${p}`, {
        headers: { Accept: "application/json" },
        timeoutMs: 4_000,
        maxBytes: 512 * 1024,
        signal,
      });
      if (!res.ok) return { status: "unavailable", hits: [] };
      const hits = parseHnAlgolia(res.json(), limit, host, { startDate, endDate, domains });
      return hits.length ? { status: "ok", hits } : { status: "unavailable", hits: [] };
    }
    if (kind === "wikipedia") {
      const lang = /[\u4e00-\u9fff]/.test(args.query) ? "zh" : "en";
      const p = new URLSearchParams({
        action: "query",
        list: "search",
        srsearch: args.query,
        srlimit: String(limit),
        format: "json",
      });
      const res = await host.http.fetchPublic(`https://${lang}.wikipedia.org/w/api.php?${p}`, {
        headers: { Accept: "application/json" },
        timeoutMs: 4_000,
        maxBytes: 512 * 1024,
        signal,
      });
      if (!res.ok) return { status: "unavailable", hits: [] };
      const hits = parseWikipediaSearch(res.json(), lang, limit, host);
      return hits.length ? { status: "ok", hits } : { status: "unavailable", hits: [] };
    }
    if (kind === "arxiv") {
      const p = new URLSearchParams({
        search_query: `all:${args.query}`,
        start: "0",
        max_results: String(limit),
        sortBy: startDate ? "submittedDate" : "relevance",
        sortOrder: "descending",
      });
      const res = await host.http.fetchPublic(`https://export.arxiv.org/api/query?${p}`, {
        headers: { Accept: "application/atom+xml, application/xml" },
        timeoutMs: 5_000,
        maxBytes: 512 * 1024,
        signal,
      });
      if (!res.ok) return { status: "unavailable", hits: [] };
      const hits = parseArxivAtom(res.text, limit, host, { startDate, endDate });
      return hits.length ? { status: "ok", hits } : { status: "unavailable", hits: [] };
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  return { status: "unavailable", hits: [] };
}

export async function check(host) {
  const exaCount = host.vault.secretCount("search.exa");
  const tavilyCount = host.vault.secretCount("search.tavily");
  if (!exaCount && !tavilyCount) {
    return {
      status: "ok",
      summary: "未配置付费 Key，当前使用免费公开源（Bing / HN / Wikipedia / arXiv）",
    };
  }
  const filters = resolveFilters({ query: "Wikimedia Foundation" });
  const results = [];
  const tasks = [];
  if (exaCount) {
    tasks.push(
      searchPaidProvider("exa", { query: "Wikimedia Foundation" }, filters, [], 1, host).then((r) =>
        results.push(r.status === "ok" ? `Exa 可用（${exaCount} 把）` : `Exa ${r.status}`),
      ),
    );
  }
  if (tavilyCount) {
    tasks.push(
      searchPaidProvider("tavily", { query: "Wikimedia Foundation" }, filters, [], 1, host).then(
        (r) =>
          results.push(r.status === "ok" ? `Tavily 可用（${tavilyCount} 把）` : `Tavily ${r.status}`),
      ),
    );
  }
  await Promise.all(tasks);
  const ok = results.some((r) => r.includes("可用"));
  return { status: ok ? "ok" : "unavailable", summary: results.join(" · ") };
}

export async function call(toolName, args, host, context) {
  if (toolName !== "web_search") {
    throw new Error(`Unsupported search tool: ${toolName}`);
  }
  const signal = context?.signal;
  const query = String(args.query ?? args.q ?? "").trim();
  if (query.length < 2) {
    throw new Error("web_search 缺少有效检索关键词 query（至少 2 个字符）");
  }
  const domains = normalizeDomains(args.domains);
  const filters = resolveFilters(args);
  if (filters.startDate && filters.endDate && filters.startDate > filters.endDate) {
    throw new Error("开始日期不能晚于结束日期");
  }
  const isNews = filters.topic === "news";
  const isDeep = args.depth === "deep" || args.depth === "advanced";
  const quick = args.depth === "quick";
  const requestedLimit = args.limit ?? args.maxResults;
  const perProviderLimit = quick ? Math.min(5, requestedLimit ?? 5) : isDeep || isNews ? 8 : 6;
  const hasDomains = domains.length > 0;
  const normalizedArgs = { ...args, query };

  const paidOrder =
    args.provider === "exa" ? ["exa"] : args.provider === "tavily" ? ["tavily"] : ["exa", "tavily"];
  const includeFree = !args.provider || args.provider === "auto";

  const freePlan = includeFree
    ? [
        ...(!isNews || hasDomains ? [{ id: "bing_web", limit: 6, weight: 0.85 }] : []),
        ...((isNews || Boolean(filters.startDate)) && !hasDomains
          ? [{ id: "bing_news", limit: 6, weight: 0.82 }]
          : []),
        ...(!quick &&
        !hasDomains &&
        ["general", "docs", "news", "concept"].includes(filters.scope)
          ? [{ id: "hn_algolia", limit: 5, weight: 0.78 }]
          : []),
        ...(!hasDomains && filters.scope === "concept"
          ? [{ id: "wikipedia", limit: 3, weight: 0.8 }]
          : []),
        ...(!hasDomains && filters.scope === "publication"
          ? [{ id: "arxiv", limit: 5, weight: 0.88 }]
          : []),
        ...(isNews && !hasDomains ? [{ id: "google_news", limit: 6, weight: 0.72 }] : []),
      ]
    : [];

  const [paidResults, freeResults] = await Promise.all([
    Promise.all(
      paidOrder.map(async (id) => ({
        id,
        result: await searchPaidProvider(
          id,
          normalizedArgs,
          filters,
          domains,
          perProviderLimit,
          host,
          signal,
        ),
      })),
    ),
    Promise.all(
      freePlan.map(async (item) => ({
        id: item.id,
        weight: item.weight,
        result: await searchFreeSource(
          item.id,
          normalizedArgs,
          filters,
          domains,
          item.limit,
          host,
          signal,
        ),
      })),
    ),
  ]);
  signal?.throwIfAborted();

  const anyPaidOk = paidResults.some((entry) => entry.result.status === "ok");
  const anyFreeOk = freeResults.some((entry) => entry.result.status === "ok");
  if (!anyPaidOk && !anyFreeOk) {
    const statusText = [...paidResults, ...freeResults]
      .map((e) => `${e.id}:${e.result.status}`)
      .join(", ");
    return {
      text: `混合搜索暂不可用（${statusText}）`,
      sources: [],
      data: { isError: true, error: `混合搜索不可用（${statusText}）` },
    };
  }

  const hits = new Map();
  const mergeHit = (providerId, hit, rank, weight) => {
    const existing = hits.get(hit.url);
    if (existing) {
      if (existing.providers.includes(providerId)) return;
      existing.providers.push(providerId);
      existing.score += weight / (rank + 4) + 0.12;
      if (!existing.snippet || hit.snippet.length > existing.snippet.length + 120) {
        existing.snippet = hit.snippet;
      }
      existing.publishedAt ??= hit.publishedAt;
      return;
    }
    hits.set(hit.url, { ...hit, providers: [providerId], score: weight / (rank + 4) });
  };

  for (const entry of paidResults) {
    if (entry.result.status !== "ok") continue;
    entry.result.hits.forEach((hit, rank) => mergeHit(entry.id, hit, rank, 1));
  }
  for (const entry of freeResults) {
    if (entry.result.status !== "ok") continue;
    entry.result.hits.forEach((hit, rank) => mergeHit(entry.id, hit, rank, entry.weight));
  }

  const sorted = [...hits.values()].sort((a, b) => {
    if (filters.startDate || filters.endDate || isNews) {
      const freshness = (hit) => {
        if (!hit.publishedAt) return -0.2;
        const age = Math.max(
          0,
          (Date.parse(filters.endDate ?? new Date().toISOString()) - Date.parse(hit.publishedAt)) /
            86_400_000,
        );
        return 0.12 / (1 + age / 14);
      };
      return (
        b.score +
        freshness(b) +
        newsAuthorityAdjustment(b.url, filters.topic) -
        (a.score + freshness(a) + newsAuthorityAdjustment(a.url, filters.topic))
      );
    }
    return b.score - a.score;
  });

  const maxResults = requestedLimit ?? (quick ? 5 : isDeep || isNews ? 12 : 10);
  const totalSnippetBudget = quick ? 1800 : isDeep ? 12_500 : 9_000;
  let usedSnippetChars = 0;
  const hostCounts = new Map();
  const selected = [];
  for (const hit of sorted) {
    if (selected.length >= maxResults) break;
    if (isNews && !hasDomains) {
      try {
        const hostname = new URL(hit.url).hostname;
        const cap = hostname === "news.google.com" ? 3 : 2;
        const used = hostCounts.get(hostname) ?? 0;
        if (used >= cap) continue;
        hostCounts.set(hostname, used + 1);
      } catch {
        // Ignore malformed URL.
      }
    }
    const remaining = Math.min(
      quick ? 360 : Infinity,
      Math.max(0, totalSnippetBudget - usedSnippetChars),
    );
    const trimmed =
      hit.snippet.length > remaining ? { ...hit, snippet: hit.snippet.slice(0, remaining) } : hit;
    usedSnippetChars += trimmed.snippet.length;
    selected.push(trimmed);
  }

  const providerStatuses = {};
  for (const entry of paidResults) providerStatuses[entry.id] = entry.result.status;
  for (const entry of freeResults) {
    if (entry.result.status === "ok") providerStatuses[entry.id] = "ok";
  }
  const crossVerifiedCount = selected.filter((item) => item.providers.length >= 2).length;
  const sources = selected.map(({ score: _, ...hit }) => hit);
  const text = sources.length
    ? sources
        .map(
          (r, i) =>
            `${i + 1}. ${r.title}${r.publishedAt ? ` (${r.publishedAt})` : ""}${r.providers.length >= 2 ? " [多源]" : ""}\n   ${r.url}\n   ${r.snippet}`,
        )
        .join("\n")
    : `未搜索到与「${query}」相关的结果。`;

  return {
    text,
    sources: sources.map(({ url, title, snippet }) => ({ url, title, snippet })),
    data: {
      source: "hybrid-web-search",
      untrusted: true,
      retrievedAt: new Date().toISOString(),
      filters: {
        scope: filters.scope,
        topic: filters.topic,
        timeRange: filters.timeRange,
        startDate: filters.startDate ?? null,
        endDate: filters.endDate ?? null,
        domains,
      },
      crossVerifiedCount,
      sources,
      providers: providerStatuses,
    },
  };
}
