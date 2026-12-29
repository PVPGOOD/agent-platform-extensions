const READ_TOOL_PATTERN =
  /^(system_status|ip_lookup$|dns_lookup$|traffic_(?!quota_set$|footprint_reset$)|audit_(?!prune$)|security_(?:investigate|suspicious_history)$|storage_(?:overview|breakdown|files_list|policy_get)$|asn_cache_list$|migrate_inspect$|update_(?:status|check|logs)$|notify_status$|agents_(?:overview|list|tasks_list|results_list|probe_compare|diag_run|trace|ping|diag_tasks_list|diag_results_list|collect_policy_get|process_snapshot|process_history|telemetry_history|host_snapshot|health_probe|health_history|days_list|day_report|anomalies_list|root_cause|compare_health|node_baseline)$|ops_(?:capabilities|pkg_check|reboot_status|history)$|auth_audit_series$|drift_history$|kernel_events_history$|pkg_inventory_history$|node_audit_timeline$)/;

const LONG_TIMEOUT_TOOLS = new Set(["agents_trace", "agents_diag_run", "agents_ping", "agents_health_probe", "ops_pkg_check", "ops_pkg_upgrade", "shell_exec"]);
const READ_CACHE_TTL_MS = new Map([
  ["system_status", 10_000],
  ["agents_overview", 10_000],
  ["agents_list", 10_000],
  ["update_status", 10_000],
  ["update_check", 60_000],
]);
const readCache = new Map();

function extractToolText(res) {
  const texts = (res?.result?.content ?? [])
    .map((entry) => (typeof entry?.text === "string" ? entry.text : ""))
    .filter(Boolean);
  return texts.join("\n") || JSON.stringify(res?.result ?? {});
}

async function resolveAgentIdByName(name, endpoint, timeoutMs, host, signal) {
  const needle = String(name ?? "").trim().toLowerCase();
  if (!needle) return null;
  const listKey = `${endpoint}|agents_list|{}`;
  const cached = readCache.get(listKey);
  let raw = cached && cached.expiresAt > Date.now() ? cached.text : null;
  if (!raw) {
    const res = await rpc(endpoint, timeoutMs, "tools/call", { name: "agents_list", arguments: {} }, host, signal);
    if (res?.result?.isError) return null;
    raw = extractToolText(res);
    readCache.set(listKey, { expiresAt: Date.now() + 10_000, text: raw });
  }
  try {
    let items = [];
    const trimmed = raw.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        items = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.agents)
            ? parsed.agents
            : Array.isArray(parsed?.items)
              ? parsed.items
              : [];
      } catch {
        items = trimmed
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => JSON.parse(line));
      }
    }
    const hit = items.find((item) => {
      if (!item || typeof item !== "object") return false;
      const candidate = String(item.name ?? item.node_name ?? item.hostname ?? "").trim().toLowerCase();
      return candidate === needle;
    });
    const id = hit ? Number(hit.id ?? hit.agent_id ?? hit.node_id) : NaN;
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

async function buildRetryArgsForIdentityMismatch(args, rawError, endpoint, timeoutMs, host, signal) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const errLower = String(rawError ?? "").toLowerCase();
  if (errLower.includes("agent not found") && args.agent_id === undefined) {
    if (args.node_id !== undefined) {
      const { node_id, ...rest } = args;
      const numeric = Number(node_id);
      if (Number.isInteger(numeric) && numeric > 0) return { ...rest, agent_id: numeric };
    }
    if (typeof args.name === "string" && args.name.trim()) {
      const resolved = await resolveAgentIdByName(args.name, endpoint, timeoutMs, host, signal);
      if (resolved !== null) {
        const { name: _unused, ...rest } = args;
        return { ...rest, agent_id: resolved };
      }
    }
  }
  if (errLower.includes("node_id or name is required") && args.node_id === undefined && args.name === undefined) {
    if (args.agent_id !== undefined) {
      const { agent_id, ...rest } = args;
      const numeric = Number(agent_id);
      if (Number.isInteger(numeric) && numeric > 0) return { ...rest, node_id: numeric };
    }
  }
  return null;
}

function compactJsonOrJsonl(raw) {
  const trimmed = raw.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return raw;
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.length ? parsed.map((item) => JSON.stringify(item)).join("\n") : "[]";
    }
    return JSON.stringify(parsed);
  } catch {
    return raw;
  }
}

export const manifest = {
  schemaVersion: 1,
  id: "moshiro",
  name: "Moshiro 探针与运维 MCP",
  navLabel: "Moshiro",
  icon: "wrench",
  description:
    "连接远程 Moshiro Streamable HTTP MCP 端点（如 /api/v1/mcp），API Key 由宿主 CredentialVault 加密托管并代填认证头。",
  category: "external",
  defaultEnabled: false,
  defaultAssignAgents: ["worker.fast", "worker.heavy"],
  secretSlots: [
    {
      slot: "moshiro.apiKey",
      label: "Moshiro API Key",
      description: "仅加密保存于宿主服务端，插件无法读取明文。",
      placeholder: "输入 Moshiro API Key",
      allowedOrigins: [],
      allowConfiguredOriginFromField: "endpoint",
      headerName: "Authorization",
      headerPrefix: "Bearer ",
    },
  ],
  fields: [
    {
      key: "endpoint",
      kind: "text",
      label: "远程 MCP 地址",
      description: "完整 Streamable HTTP 端点 URL（例如 https://host/api/v1/mcp）。",
      placeholder: "https://moshirodash.example.com/api/v1/mcp",
      default: "",
    },
    {
      key: "timeoutSeconds",
      kind: "number",
      label: "单次请求超时（秒）",
      default: 20,
      min: 5,
      max: 60,
    },
  ],
  tools: [
    {
      name: "moshiro_health",
      description: "检查 Moshiro 外部服务声明与连接状态（实际鉴权与密钥由宿主管理）。",
      requiredRole: "admin",
      risk: "read",
      inputSchema: { type: "object", properties: {} },
    },
  ],
};

async function rpc(endpoint, timeoutMs, method, params, host, signal) {
  const res = await host.vault.fetchWithSecret("moshiro.apiKey", endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) }),
    timeoutMs,
    signal,
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error("Moshiro API Key 认证失败");
  }
  if (!res.ok) {
    throw new Error(`Moshiro MCP 返回 HTTP ${res.status}`);
  }
  const data = res.json();
  if (data?.error) {
    throw new Error(typeof data.error.message === "string" ? data.error.message : "Moshiro MCP 调用失败");
  }
  return data;
}

export async function check(host, context) {
  const endpoint = typeof context?.config?.endpoint === "string" ? context.config.endpoint.trim() : "";
  if (!endpoint) return { status: "unavailable", summary: "请先填写远程 MCP 地址并保存" };
  if (!host.vault.hasSecret("moshiro.apiKey")) return { status: "auth", summary: "请先填写 Moshiro API Key 并保存" };
  const timeoutMs = Math.min(60, Math.max(5, Number(context?.config?.timeoutSeconds ?? 20))) * 1000;
  try {
    await rpc(endpoint, timeoutMs, "initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "mcp-client", version: "1.0.0" },
    }, host, context?.signal);
    const listRes = await rpc(endpoint, timeoutMs, "tools/list", undefined, host, context?.signal);
    const rawTools = Array.isArray(listRes?.result?.tools) ? listRes.result.tools : [];
    const tools = rawTools
      .filter((t) => typeof t?.name === "string" && t.name.length > 0)
      .map((t) => {
        const isRead = READ_TOOL_PATTERN.test(t.name);
        return {
          name: `moshiro_${t.name}`,
          description: typeof t.description === "string" ? t.description : t.name,
          requiredRole: isRead ? "admin" : "owner",
          risk: isRead ? "read" : "write",
          ...(LONG_TIMEOUT_TOOLS.has(t.name) ? { timeoutMs: 45_000 } : {}),
          inputSchema:
            t.inputSchema && typeof t.inputSchema === "object"
              ? t.inputSchema
              : { type: "object", properties: {} },
        };
      });
    return { status: "ok", summary: `连接正常，已同步 ${tools.length} 个工具`, tools };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: message.includes("认证失败") ? "auth" : "unavailable",
      summary: message,
    };
  }
}

export async function call(toolName, args, host, context) {
  if (toolName === "moshiro_health") {
    return {
      text: "Moshiro 插件已就绪；具体服务端点与加密密钥（sk）由宿主 CredentialVault 托管。",
      sources: [],
    };
  }
  if (!toolName.startsWith("moshiro_")) {
    throw new Error(`Unsupported moshiro tool: ${toolName}`);
  }
  const endpoint = typeof context?.config?.endpoint === "string" ? context.config.endpoint.trim() : "";
  if (!endpoint || !host.vault.hasSecret("moshiro.apiKey")) {
    return { data: { isError: true, error: "Moshiro MCP 未配置地址或密钥" } };
  }
  const remoteName = toolName.slice("moshiro_".length);
  const isRead = READ_TOOL_PATTERN.test(remoteName);
  const baseTimeoutMs = Math.min(60, Math.max(5, Number(context?.config?.timeoutSeconds ?? 20))) * 1000;
  const timeoutMs = LONG_TIMEOUT_TOOLS.has(remoteName) ? Math.max(baseTimeoutMs, 45_000) : baseTimeoutMs;
  const ttlMs = READ_CACHE_TTL_MS.get(remoteName) ?? 0;
  const cacheKey = `${endpoint}|${remoteName}|${JSON.stringify(args ?? {})}`;
  if (ttlMs > 0) {
    const cached = readCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { text: cached.text };
    }
  }
  try {
    let res = await rpc(
      endpoint,
      timeoutMs,
      "tools/call",
      { name: remoteName, arguments: args },
      host,
      context?.signal,
    );
    let rawOutput = extractToolText(res);
    if (res?.result?.isError) {
      const retryArgs = await buildRetryArgsForIdentityMismatch(
        args,
        rawOutput,
        endpoint,
        timeoutMs,
        host,
        context?.signal,
      );
      if (retryArgs) {
        res = await rpc(
          endpoint,
          timeoutMs,
          "tools/call",
          { name: remoteName, arguments: retryArgs },
          host,
          context?.signal,
        );
        rawOutput = extractToolText(res);
      }
    }
    if (!isRead) readCache.clear();
    if (res?.result?.isError) return { data: { isError: true, error: rawOutput } };
    const output = isRead ? compactJsonOrJsonl(rawOutput) : rawOutput;
    if (ttlMs > 0) {
      readCache.set(cacheKey, { expiresAt: Date.now() + ttlMs, text: output });
    }
    return { text: output };
  } catch (err) {
    return { data: { isError: true, error: err instanceof Error ? err.message : String(err) } };
  }
}
