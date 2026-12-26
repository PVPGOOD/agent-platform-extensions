export const manifest = {
  schemaVersion: 1,
  id: "search",
  name: "混合联网搜索（Exa + Tavily）",
  navLabel: "联网搜索",
  icon: "search",
  description: "通过 Exa 与 Tavily 执行公开联网检索，密钥由宿主 CredentialVault 加密托管并支持自动轮换。",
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
        "用公开来源交叉检索，返回去重后的摘要、日期和出处。不要传会话隐私或密钥。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 14_000,
      inputSchema: {
        type: "object",
        required: ["query"],
        properties: {
          query: { type: "string", minLength: 2, maxLength: 400 },
          provider: { type: "string", enum: ["auto", "exa", "tavily"], default: "auto" },
          maxResults: { type: "integer", minimum: 1, maximum: 12, default: 6 },
          scope: {
            type: "string",
            enum: ["concept", "docs", "news", "publication", "finance", "general"],
          },
          timeRange: {
            type: "string",
            enum: ["24h", "7d", "14d", "30d", "90d", "1y", "2y"],
          },
          domains: { type: "array", maxItems: 10, items: { type: "string" } },
        },
      },
    },
  ],
};

function startDateForRange(range) {
  const daysMap = { "24h": 1, "7d": 7, "14d": 14, "30d": 30, "90d": 90, "1y": 365, "2y": 730 };
  const days = daysMap[range];
  if (!days) return undefined;
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

async function searchExa(args, host, signal) {
  const startDate = args.timeRange ? startDateForRange(args.timeRange) : undefined;
  const payload = {
    query: args.query,
    numResults: args.maxResults ?? 6,
    contents: { text: { maxCharacters: 450 } },
    ...(startDate ? { startPublishedDate: `${startDate}T00:00:00.000Z` } : {}),
    ...(Array.isArray(args.domains) && args.domains.length ? { includeDomains: args.domains } : {}),
  };
  const res = await host.vault.fetchWithSecret("search.exa", "https://api.exa.ai/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    timeoutMs: 12_000,
    signal,
  });
  if (!res.ok) throw new Error(`Exa HTTP ${res.status}`);
  const data = res.json();
  return (data?.results ?? []).slice(0, args.maxResults ?? 6).map((item) => ({
    url: String(item.url ?? ""),
    title: String(item.title ?? item.url ?? ""),
    snippet: host.text.stripHtml(String(item.text ?? item.summary ?? "")).slice(0, 360),
    publishedDate: item.publishedDate ?? null,
    provider: "exa",
  }));
}

async function searchTavily(args, host, signal) {
  const topic = args.scope === "news" || args.scope === "finance" ? args.scope : "general";
  const payload = {
    query: args.query,
    topic,
    max_results: args.maxResults ?? 6,
    include_answer: false,
    ...(Array.isArray(args.domains) && args.domains.length ? { include_domains: args.domains } : {}),
  };
  const res = await host.vault.fetchWithSecret("search.tavily", "https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    timeoutMs: 12_000,
    signal,
  });
  if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
  const data = res.json();
  return (data?.results ?? []).slice(0, args.maxResults ?? 6).map((item) => ({
    url: String(item.url ?? ""),
    title: String(item.title ?? item.url ?? ""),
    snippet: host.text.stripHtml(String(item.content ?? "")).slice(0, 360),
    publishedDate: item.published_date ?? null,
    provider: "tavily",
  }));
}

export async function check(host) {
  const exaCount = host.vault.secretCount("search.exa");
  const tavilyCount = host.vault.secretCount("search.tavily");
  if (!exaCount && !tavilyCount) {
    return { status: "auth", summary: "未配置 Exa 或 Tavily API Key" };
  }
  const results = [];
  if (exaCount) {
    try {
      await searchExa({ query: "Wikimedia Foundation", maxResults: 1 }, host);
      results.push(`Exa 可用（${exaCount} 把）`);
    } catch {
      results.push("Exa 不可用");
    }
  }
  if (tavilyCount) {
    try {
      await searchTavily({ query: "Wikimedia Foundation", maxResults: 1 }, host);
      results.push(`Tavily 可用（${tavilyCount} 把）`);
    } catch {
      results.push("Tavily 不可用");
    }
  }
  const ok = results.some((r) => r.includes("可用"));
  return { status: ok ? "ok" : "unavailable", summary: results.join(" · ") };
}

export async function call(toolName, args, host, context) {
  if (toolName !== "web_search") {
    throw new Error(`Unsupported search tool: ${toolName}`);
  }
  const order =
    args.provider === "exa" ? ["exa"] : args.provider === "tavily" ? ["tavily"] : ["exa", "tavily"];

  const errors = [];
  for (const provider of order) {
    try {
      const results =
        provider === "exa"
          ? await searchExa(args, host, context?.signal)
          : await searchTavily(args, host, context?.signal);
      const text = results.length
        ? results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`).join("\n")
        : `未搜索到与「${args.query}」相关的结果。`;
      return {
        text,
        sources: results.map(({ url, title, snippet }) => ({ url, title, snippet })),
        data: { provider, results },
      };
    } catch (err) {
      errors.push(`${provider}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { text: `联网搜索失败（${errors.join("；")}）`, sources: [] };
}
