import path from "node:path";

export const manifest = {
  schemaVersion: 1,
  id: "web-fetch",
  name: "网页抓取与无头浏览器（内置只读）",
  navLabel: "网页抓取",
  icon: "globe",
  description:
    "支持公开网页抓取与官网/文档读取：默认 HTTP 极速抓取并复用宿主正文清洗与表格提取，遇到 SPA 页面自动回退宿主 CloakBrowser/Chrome 渲染。",
  category: "research",
  defaultEnabled: true,
  secretSlots: [],
  fields: [
    {
      key: "enableBrowserFallback",
      kind: "boolean",
      label: "SPA 页面自动回退无头浏览器渲染",
      default: true,
    },
    {
      key: "browserPath",
      kind: "text",
      label: "自定义 CloakBrowser / Chrome 路径（可选）",
      description: "留空自动优先探测 ~/.cloakbrowser，其次回退系统 Chrome / Edge。",
      placeholder: "留空自动探测",
      default: "",
    },
    {
      key: "timeoutSeconds",
      kind: "number",
      label: "单次抓取超时（秒）",
      description: "范围 5–60 秒，包含无头浏览器渲染等待时间。",
      default: 20,
      min: 5,
      max: 60,
    },
  ],
  tools: [
    {
      name: "web_fetch",
      description:
        "直接抓取已知公开 HTTPS URL 的网页正文与表格（用户给出具体网址时直接调用本工具，勿先 web_search；不支持直接解析二进制 PDF）；找官方文档子页用 docsQuery（≤80字），核实细节用 focus（≤80字）。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 30_000,
      inputSchema: {
        type: "object",
        required: ["url"],
        properties: {
          url: { type: "string", minLength: 8, maxLength: 2048 },
          mode: { type: "string", enum: ["auto", "http", "browser"], default: "auto" },
          maxChars: { type: "integer", minimum: 100, maximum: 30_000, default: 6500 },
          includeLinks: { type: "boolean", default: false },
          docsQuery: { type: "string", minLength: 1, maxLength: 200 },
          focus: { type: "string", minLength: 1, maxLength: 200 },
        },
      },
    },
    {
      name: "web_fetch_batch",
      description:
        "一次并发抓取 2–5 个已知公开 HTTPS URL 的精简正文摘录（支持统一 focus 聚焦词），单条失败不影响其余页面；优先替代多轮串行 web_fetch。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 35_000,
      inputSchema: {
        type: "object",
        required: ["urls"],
        properties: {
          urls: {
            type: "array",
            maxItems: 5,
            items: { type: "string" },
          },
          focus: { type: "string", minLength: 1, maxLength: 200 },
          maxCharsPerPage: { type: "integer", minimum: 400, maximum: 8000, default: 2800 },
          mode: { type: "string", enum: ["auto", "http"], default: "auto" },
        },
      },
    },
    {
      name: "web_image_inspect",
      description: "检查公开图片链接的可用性、MIME 类型与字节大小（内置 SSRF 防护）。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 20_000,
      inputSchema: {
        type: "object",
        required: ["url"],
        properties: {
          url: { type: "string", minLength: 8, maxLength: 2048 },
        },
      },
    },
  ],
};

const BINARY_CONTENT_TYPE_RE =
  /^(?:application\/(?:pdf|octet-stream|zip|gzip|x-gzip|x-tar|x-7z-compressed|x-rar-compressed|msword|vnd\.ms-|vnd\.openxmlformats-)|image\/|audio\/|video\/|font\/)/i;

function detectBinaryPayload(contentType, text) {
  const mime = contentType.split(";")[0].trim().toLowerCase();
  if (BINARY_CONTENT_TYPE_RE.test(mime)) return mime;
  if (text.startsWith("%PDF-")) return "application/pdf";
  return null;
}

function looksLikeSpaShell(rawHtml, extractedText) {
  if (extractedText.length >= 240) return false;
  const hasScript = /<script\b/i.test(rawHtml);
  const hasMountNode =
    /id=["'](?:root|app|__next|__nuxt|svelte)["']/i.test(rawHtml) ||
    /enable javascript|loading\.\.\./i.test(rawHtml);
  return hasScript && (hasMountNode || extractedText.length < 80);
}

function sliceExcerpt(text, maxChars, focus, host) {
  if (!focus) {
    return {
      focusMatched: false,
      truncated: text.length > maxChars,
      content: text.slice(0, maxChars),
    };
  }
  const hit = host.text.findFocus(text, focus);
  if (!hit) {
    return {
      focusMatched: false,
      truncated: text.length > maxChars,
      content: text.slice(0, maxChars),
    };
  }
  const start = Math.max(0, hit.index - Math.floor(maxChars / 5));
  const end = Math.min(text.length, start + maxChars);
  return {
    focusMatched: true,
    truncated: start > 0 || end < text.length,
    content: `${start > 0 ? "...(truncated)\n" : ""}${text.slice(start, end)}${end < text.length ? "\n...(truncated)" : ""}`,
  };
}

export async function check(host, context) {
  const preferred = typeof context?.config?.browserPath === "string" ? context.config.browserPath : "";
  const detected = host.browser?.detect(preferred) ?? null;
  if (detected) {
    const label = detected.toLowerCase().includes(".cloakbrowser")
      ? `CloakBrowser (${path.basename(path.dirname(detected))})`
      : path.basename(detected);
    return { status: "ok", summary: `无头浏览器可用：${label}` };
  }
  return {
    status: context?.config?.enableBrowserFallback === false ? "ok" : "unavailable",
    summary: "未检测到本机 CloakBrowser / Chrome / Edge，仅支持 HTTP 静态抓取",
  };
}

const MAX_CONCURRENT_PER_DOMAIN = 3;
const domainInFlight = new Map();
const inFlightRequests = new Map();

function domainKey(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return "__invalid__";
  }
}

async function withDomainLimit(rawUrl, fn, signal) {
  const hostKey = domainKey(rawUrl);
  let state = domainInFlight.get(hostKey);
  if (!state) {
    state = { active: 0, waiters: [] };
    domainInFlight.set(hostKey, state);
  }
  if (state.active >= MAX_CONCURRENT_PER_DOMAIN) {
    await new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason ?? new Error("Aborted"));
        return;
      }
      const waiter = { resolve, reject };
      if (signal) {
        const onAbort = () => {
          const idx = state.waiters.indexOf(waiter);
          if (idx >= 0) state.waiters.splice(idx, 1);
          reject(signal.reason ?? new Error("Aborted"));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        waiter.cleanup = () => signal.removeEventListener("abort", onAbort);
      }
      state.waiters.push(waiter);
    });
  } else {
    state.active += 1;
  }
  try {
    return await fn();
  } finally {
    const next = state.waiters.shift();
    if (next) {
      next.cleanup?.();
      next.resolve();
    } else {
      state.active = Math.max(0, state.active - 1);
      if (state.active === 0 && state.waiters.length === 0) {
        domainInFlight.delete(hostKey);
      }
    }
  }
}

export async function call(toolName, args, host, context) {
  if (toolName === "web_fetch_batch") {
    const rawUrls = Array.isArray(args?.urls) ? args.urls : [];
    const uniqueUrls = [
      ...new Set(rawUrls.map((u) => String(u ?? "").trim()).filter((u) => /^https?:\/\//i.test(u))),
    ].slice(0, 5);
    if (!uniqueUrls.length) {
      return {
        text: "urls 不能为空，至少传入 1 个公开 http(s) URL",
        sources: [],
        data: { isError: true, error: "empty_urls" },
      };
    }
    const maxCharsPerPage = Math.max(400, Math.min(8000, Number(args?.maxCharsPerPage ?? 2800)));
    const focus = typeof args?.focus === "string" && args.focus.trim() ? args.focus.trim() : undefined;
    const mode = args?.mode === "http" ? "http" : "auto";

    const settled = await Promise.all(
      uniqueUrls.map(async (url) => {
        try {
          const single = await call(
            "web_fetch",
            { url, mode, maxChars: maxCharsPerPage, ...(focus ? { focus } : {}) },
            host,
            context,
          );
          const isErr = Boolean(single?.data?.isError);
          return {
            url,
            ok: !isErr,
            title: single?.data?.title ?? url,
            text: single?.text ?? "",
            sources: single?.sources ?? [],
            data: single?.data ?? {},
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          return {
            url,
            ok: false,
            title: url,
            text: `抓取失败：${message}`,
            sources: [],
            data: { isError: true, error: message, url },
          };
        }
      }),
    );

    const okCount = settled.filter((s) => s.ok).length;
    const failCount = settled.length - okCount;
    const sources = settled.flatMap((s) => s.sources);
    const blocks = settled.map(
      (s, i) => `=== [${i + 1}] ${s.ok ? s.title : `[FAIL] ${s.url}`} ===\n${s.text}`,
    );
    return {
      text: `批量抓取完成：成功 ${okCount}/${settled.length}${failCount ? `（失败 ${failCount}）` : ""}\n\n${blocks.join("\n\n")}`,
      sources,
      data: {
        okCount,
        failCount,
        results: settled.map((s) => ({
          url: s.url,
          ok: s.ok,
          title: s.title,
          ...(s.ok ? { modeUsed: s.data?.modeUsed, truncated: s.data?.truncated, focusMatched: s.data?.focusMatched } : { error: s.data?.error }),
        })),
      },
    };
  }

  const sfKey = JSON.stringify([
    toolName,
    args?.url ?? "",
    args?.mode ?? "auto",
    args?.maxChars ?? "",
    args?.focus ?? "",
    args?.docsQuery ?? "",
    Boolean(args?.includeLinks),
  ]);
  const existing = inFlightRequests.get(sfKey);
  if (existing) return existing;
  const run = withDomainLimit(
    args?.url ?? "",
    () => executeCall(toolName, args, host, context),
    context?.signal,
  ).finally(() => {
    if (inFlightRequests.get(sfKey) === run) inFlightRequests.delete(sfKey);
  });
  inFlightRequests.set(sfKey, run);
  return run;
}

async function executeCall(toolName, args, host, context) {
  const timeoutMs = Math.min(60, Math.max(5, Number(context?.config?.timeoutSeconds ?? 20))) * 1000;
  const signal = context?.signal;

  if (toolName === "web_image_inspect") {
    const res = await host.http.fetchPublicBytes(args.url, {
      timeoutMs,
      maxBytes: 4 * 1024 * 1024,
      signal,
    });
    const contentType = res.headers["content-type"] ?? "";
    const ok = res.ok && /^image\//i.test(contentType);
    return {
      text: ok
        ? `图片可访问：${res.url}（${contentType}，${res.bytes.byteLength} 字节）`
        : `目标不是有效图片或无法访问（HTTP ${res.status}，${contentType}）`,
      sources: ok ? [{ url: res.url, title: args.url }] : [],
      data: { url: res.url, status: res.status, contentType, bytes: res.bytes.byteLength, ok },
    };
  }

  if (toolName !== "web_fetch") {
    throw new Error(`Unsupported web-fetch tool: ${toolName}`);
  }

  const focus =
    typeof args.focus === "string" && args.focus.trim() ? args.focus.trim().slice(0, 80) : undefined;
  const docsQuery =
    typeof args.docsQuery === "string" && args.docsQuery.trim()
      ? args.docsQuery.trim().slice(0, 80)
      : undefined;
  const maxChars = Math.max(500, Math.min(30_000, Number(args.maxChars ?? (focus ? 4500 : 6500))));
  const mode = args.mode ?? "auto";
  const allowBrowser = context?.config?.enableBrowserFallback !== false && Boolean(host.browser);
  const browserPath = typeof context?.config?.browserPath === "string" ? context.config.browserPath : undefined;

  if (mode === "browser" && host.browser) {
    const dom = await host.browser.render(args.url, { browserPath, timeoutMs, signal });
    const extracted = await host.text.extractReadableHtml(dom, args.url);
    const sliced = sliceExcerpt(extracted.content, maxChars, focus, host);
    return {
      text: `${extracted.title ? `${extracted.title}\n` : ""}Source: ${args.url}\n\n${sliced.content}`,
      sources: [{ url: args.url, title: extracted.title || args.url, snippet: sliced.content.slice(0, 300) }],
      data: { url: args.url, modeUsed: "browser", ...sliced, title: extracted.title, links: args.includeLinks ? extracted.links : [] },
    };
  }

  const res = await host.http.fetchPublic(args.url, {
    timeoutMs,
    maxBytes: 2 * 1024 * 1024,
    signal,
  });
  if (!res.ok) {
    if (mode === "auto" && allowBrowser && (res.status === 403 || res.status === 429) && host.browser.detect(browserPath)) {
      const dom = await host.browser.render(res.url, { browserPath, timeoutMs, signal });
      const extracted = await host.text.extractReadableHtml(dom, res.url);
      const sliced = sliceExcerpt(extracted.content, maxChars, focus, host);
      return {
        text: `${extracted.title ? `${extracted.title}\n` : ""}Source: ${res.url}\n\n${sliced.content}`,
        sources: [{ url: res.url, title: extracted.title || res.url, snippet: sliced.content.slice(0, 300) }],
        data: { url: res.url, modeUsed: "browser", ...sliced, title: extracted.title },
      };
    }
    return {
      text: `网页抓取失败（HTTP ${res.status}）：${args.url}`,
      sources: [],
      data: {
        isError: true,
        error: `网页抓取失败（HTTP ${res.status}）：${args.url}`,
        status: res.status,
        url: args.url,
      },
    };
  }

  const contentType = (res.headers["content-type"] ?? "").toLowerCase();
  const binaryMime = detectBinaryPayload(contentType, res.text);
  if (binaryMime) {
    throw new Error(
      `不支持直接解析二进制文件（${binaryMime}）：${res.url}，请改查网页版、官方摘要页或搜索引擎检索文档要点`,
    );
  }
  if (!contentType.includes("html") && !contentType.includes("xhtml")) {
    const clean = contentType.includes("markdown") ? host.text.sanitizeMarkdown(res.text) : res.text;
    const sliced = sliceExcerpt(clean, maxChars, focus, host);
    const links = docsQuery ? host.text.docsLinks(res.text, res.url, docsQuery) : [];
    return {
      text: `Source: ${res.url}\n\n${sliced.content}`,
      sources: [{ url: res.url, title: res.url, snippet: sliced.content.slice(0, 300) }],
      data: { url: res.url, modeUsed: "http", contentType, ...sliced, links },
    };
  }

  let extracted = await host.text.extractReadableHtml(res.text, res.url);
  let modeUsed = "http";
  if (mode === "auto" && allowBrowser && looksLikeSpaShell(res.text, extracted.content) && host.browser.detect(browserPath)) {
    const dom = await host.browser.render(res.url, { browserPath, timeoutMs, signal });
    extracted = await host.text.extractReadableHtml(dom, res.url);
    modeUsed = "browser";
  }

  const sliced = sliceExcerpt(extracted.content, maxChars, focus, host);
  const links = docsQuery
    ? host.text.docsLinks(res.text, res.url, docsQuery)
    : args.includeLinks
      ? extracted.links.slice(0, 25)
      : [];

  return {
    text: `${extracted.title ? `${extracted.title}\n` : ""}Source: ${res.url}\n\n${sliced.content}`,
    sources: [{ url: res.url, title: extracted.title || res.url, snippet: sliced.content.slice(0, 300) }],
    data: {
      url: res.url,
      modeUsed,
      title: extracted.title,
      description: extracted.description,
      ...(args.docsQuery ? { docsQuery: args.docsQuery } : {}),
      ...sliced,
      links,
    },
  };
}
