export const manifest = {
  schemaVersion: 1,
  id: "ai-models",
  name: "AI 模型目录与开源趋势（内置只读）",
  navLabel: "AI 模型",
  icon: "search",
  description:
    "免 API Key 直连 OpenRouter 公开模型目录与 Hugging Face Hub 公开 API，一次查询近期新发布 AI 模型、上下文长度、官方参考定价与开源权重热门趋势。",
  category: "research",
  defaultEnabled: true,
  defaultAssignAgents: ["chat.main", "worker.fast", "worker.heavy"],
  secretSlots: [],
  tools: [
    {
      name: "ai_models_catalog",
      description:
        "从 OpenRouter 公开模型目录一次查询主流与近期发布的 AI 模型列表、发布日期、上下文窗口与参考输入/输出定价（$/1M tokens），适合新模型盘点、规格对比与价格核实。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 15_000,
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", maxLength: 120, description: "模型名/系列关键词，如 claude / gemini / gpt / deepseek / qwen" },
          provider: { type: "string", maxLength: 60, description: "按厂商前缀过滤，如 openai / anthropic / google / deepseek / qwen / x-ai" },
          recentDays: { type: "integer", minimum: 1, maximum: 365, description: "仅看最近 N 天上线目录的模型" },
          sort: { type: "string", enum: ["newest", "context", "cheapest"], default: "newest" },
          limit: { type: "integer", minimum: 1, maximum: 30, default: 15 },
        },
      },
    },
    {
      name: "hf_models_lookup",
      description:
        "查询 Hugging Face Hub 热门趋势或指定关键词/组织的开源模型（含下载量、点赞数、任务类型与更新时间）。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 15_000,
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", maxLength: 120 },
          author: { type: "string", maxLength: 80, description: "组织或作者名，如 Qwen / deepseek-ai / meta-llama / google / mistralai" },
          pipelineTag: { type: "string", maxLength: 60, description: "如 text-generation / image-text-to-text / feature-extraction" },
          sort: { type: "string", enum: ["trending", "downloads", "likes", "lastModified"], default: "trending" },
          limit: { type: "integer", minimum: 1, maximum: 25, default: 12 },
        },
      },
    },
  ],
};

const CATALOG_TTL_MS = 15 * 60_000;
let openRouterCache = null;

function formatPricePerMillion(rawPerToken) {
  const num = Number(rawPerToken);
  if (!Number.isFinite(num) || num < 0) return null;
  if (num === 0) return 0;
  return Number((num * 1_000_000).toFixed(3));
}

function formatCreatedDate(unixSeconds) {
  const num = Number(unixSeconds);
  if (!Number.isFinite(num) || num <= 0) return null;
  return new Date(num * 1000).toISOString().slice(0, 10);
}

async function loadOpenRouterModels(host, signal) {
  if (openRouterCache && openRouterCache.expiresAt > Date.now()) {
    return openRouterCache.models;
  }
  const res = await host.http.fetchPublic("https://openrouter.ai/api/v1/models", {
    headers: { Accept: "application/json" },
    timeoutMs: 12_000,
    maxBytes: 4 * 1024 * 1024,
    signal,
  });
  if (!res.ok) {
    throw new Error(`OpenRouter 模型目录请求失败（HTTP ${res.status}）`);
  }
  const rawList = Array.isArray(res.json()?.data) ? res.json().data : [];
  const models = rawList.map((m) => {
    const id = String(m?.id ?? "");
    const provider = id.includes("/") ? id.split("/")[0] : "";
    const promptPer1M = formatPricePerMillion(m?.pricing?.prompt);
    const completionPer1M = formatPricePerMillion(m?.pricing?.completion);
    return {
      id,
      provider,
      name: String(m?.name ?? id),
      created: Number(m?.created ?? 0) || 0,
      createdDate: formatCreatedDate(m?.created),
      contextLength: Number(m?.context_length ?? 0) || null,
      maxCompletionTokens: Number(m?.top_provider?.max_completion_tokens ?? 0) || null,
      inputModalities: Array.isArray(m?.architecture?.input_modalities) ? m.architecture.input_modalities : [],
      promptPer1M,
      completionPer1M,
    };
  });
  openRouterCache = { models, expiresAt: Date.now() + CATALOG_TTL_MS };
  return models;
}

export async function check(host) {
  try {
    const res = await host.http.fetchPublic("https://huggingface.co/api/models?limit=1", { timeoutMs: 8_000 });
    return res.ok
      ? { status: "ok", summary: "OpenRouter 与 Hugging Face 公开模型目录可达（免 API Key）" }
      : { status: "limited", summary: `Hugging Face API 返回 HTTP ${res.status}` };
  } catch (err) {
    return { status: "unavailable", summary: err instanceof Error ? err.message : "连接失败" };
  }
}

export async function call(toolName, args, host, context) {
  const signal = context?.signal;

  if (toolName === "ai_models_catalog") {
    const models = await loadOpenRouterModels(host, signal);
    const providerFilter = typeof args.provider === "string" ? args.provider.trim().toLowerCase() : "";
    const queryFilter = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
    const recentDays = typeof args.recentDays === "number" ? args.recentDays : null;
    const cutoffSec = recentDays ? Math.floor((Date.now() - recentDays * 86_400_000) / 1000) : 0;
    const sort = args.sort ?? "newest";
    const limit = Math.max(1, Math.min(30, Number(args.limit ?? 15)));

    let filtered = models.filter((m) => {
      if (providerFilter && !m.provider.toLowerCase().includes(providerFilter)) return false;
      if (queryFilter && !m.id.toLowerCase().includes(queryFilter) && !m.name.toLowerCase().includes(queryFilter)) {
        return false;
      }
      if (cutoffSec && m.created < cutoffSec) return false;
      return true;
    });

    if (sort === "context") {
      filtered = [...filtered].sort((a, b) => (b.contextLength ?? 0) - (a.contextLength ?? 0));
    } else if (sort === "cheapest") {
      filtered = [...filtered]
        .filter((m) => m.promptPer1M !== null)
        .sort((a, b) => (a.promptPer1M ?? 9999) - (b.promptPer1M ?? 9999));
    } else {
      filtered = [...filtered].sort((a, b) => b.created - a.created);
    }

    const shown = filtered.slice(0, limit);
    const lines = [
      `AI 模型目录（共匹配 ${filtered.length} 个，展示 ${shown.length} 个，排序=${sort}）：`,
      ...shown.map((m) => {
        const ctx = m.contextLength ? `${Math.round(m.contextLength / 1000)}K ctx` : "ctx=?";
        const price =
          m.promptPer1M !== null && m.completionPer1M !== null
            ? `$${m.promptPer1M}/$${m.completionPer1M} per 1M`
            : "price=?";
        return `- ${m.id} (${m.createdDate ?? "?"}) · ${ctx} · ${price}${m.inputModalities.length ? ` · [${m.inputModalities.join(",")}]` : ""}`;
      }),
    ];
    return {
      text: lines.join("\n"),
      sources: [{ url: "https://openrouter.ai/models", title: "OpenRouter Public Models Catalog" }],
      data: { totalMatched: filtered.length, models: shown },
    };
  }

  if (toolName === "hf_models_lookup") {
    const limit = Math.max(1, Math.min(25, Number(args.limit ?? 12)));
    const p = new URLSearchParams({ limit: String(limit) });
    if (args.query) p.set("search", String(args.query).trim());
    if (args.author) p.set("author", String(args.author).trim());
    if (args.pipelineTag) p.set("pipeline_tag", String(args.pipelineTag).trim());
    const sortMap = {
      trending: "trendingScore",
      downloads: "downloads",
      likes: "likes",
      lastModified: "lastModified",
    };
    p.set("sort", sortMap[args.sort ?? "trending"] ?? "trendingScore");
    p.set("direction", "-1");

    const res = await host.http.fetchPublic(`https://huggingface.co/api/models?${p}`, {
      headers: { Accept: "application/json" },
      timeoutMs: 12_000,
      signal,
    });
    if (!res.ok) {
      return {
        text: `Hugging Face API 请求失败（HTTP ${res.status}）`,
        sources: [],
        data: { isError: true, status: res.status },
      };
    }
    const items = (Array.isArray(res.json()) ? res.json() : []).slice(0, limit).map((m) => {
      const id = String(m?.id ?? m?.modelId ?? "");
      return {
        id,
        pipelineTag: m?.pipeline_tag ?? null,
        downloads: typeof m?.downloads === "number" ? m.downloads : null,
        likes: typeof m?.likes === "number" ? m.likes : null,
        lastModified: m?.lastModified ? String(m.lastModified).slice(0, 10) : null,
        url: `https://huggingface.co/${id}`,
      };
    });
    const lines = [
      `Hugging Face 模型（共 ${items.length} 条，排序=${args.sort ?? "trending"}）：`,
      ...items.map(
        (m) =>
          `- ${m.id}${m.pipelineTag ? ` [${m.pipelineTag}]` : ""} · ♥${m.likes ?? 0} · ↓${m.downloads?.toLocaleString("en-US") ?? "?"} · ${m.lastModified ?? ""}`,
      ),
    ];
    return {
      text: lines.join("\n"),
      sources: items.slice(0, 6).map((m) => ({ url: m.url, title: m.id })),
      data: { models: items },
    };
  }

  throw new Error(`Unsupported ai-models tool: ${toolName}`);
}
