export const manifest = {
  schemaVersion: 1,
  id: "dev-registry",
  name: "包生态与运行时版本查询（内置只读）",
  navLabel: "包与版本",
  icon: "terminal",
  description:
    "免 API Key 直连官方结构化接口查询 Node.js / Python / Go / Rust / Bun / Deno 最新版本与 LTS 周期，以及 npm / PyPI / crates.io / JSR 包的批量版本、下载量与仓库元数据。",
  category: "research",
  defaultEnabled: true,
  defaultAssignAgents: ["chat.main", "worker.fast", "worker.heavy"],
  secretSlots: [],
  tools: [
    {
      name: "runtime_release_info",
      description:
        "直接查询主流编程语言或运行时的官方结构化发布与 LTS 版本信息（nodejs / python / go / rust / bun / deno），比抓官网网页更快更精确。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 15_000,
      inputSchema: {
        type: "object",
        required: ["runtime"],
        properties: {
          runtime: {
            type: "string",
            enum: ["nodejs", "node", "node.js", "python", "py", "go", "golang", "rust", "bun", "deno"],
          },
          limit: { type: "integer", minimum: 1, maximum: 15, default: 6 },
        },
      },
    },
    {
      name: "pkg_registry_lookup",
      description:
        "一次批量查询 1–6 个开源包在官方包仓库（npm / pypi / crates / jsr）的最新版本、发布日期、下载量、许可证与仓库链接。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 20_000,
      inputSchema: {
        type: "object",
        required: ["ecosystem", "names"],
        properties: {
          ecosystem: {
            type: "string",
            enum: ["npm", "pypi", "crates", "jsr"],
          },
          names: {
            type: "array",
            maxItems: 6,
            items: { type: "string" },
          },
        },
      },
    },
  ],
};

const CACHE_TTL_MS = 5 * 60_000;
const cache = new Map();

async function cachedFetch(key, ttlMs, loader) {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const value = await loader();
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

function isoDate(raw) {
  if (!raw) return null;
  const ts = Date.parse(String(raw));
  return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : String(raw).slice(0, 10);
}

function normalizeRepoUrl(raw) {
  if (!raw) return null;
  const url = typeof raw === "string" ? raw : typeof raw?.url === "string" ? raw.url : "";
  if (!url) return null;
  return url
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/\.git$/, "");
}

async function queryNodejs(limit, host, signal) {
  const [distRes, schedRes] = await Promise.all([
    host.http.fetchPublic("https://nodejs.org/dist/index.json", {
      timeoutMs: 12_000,
      maxBytes: 4 * 1024 * 1024,
      signal,
    }),
    host.http.fetchPublic("https://raw.githubusercontent.com/nodejs/Release/main/schedule.json", {
      timeoutMs: 10_000,
      maxBytes: 512 * 1024,
      signal,
    }),
  ]);
  if (!distRes.ok) {
    throw new Error(`Node.js index.json 请求失败（HTTP ${distRes.status}）`);
  }
  const releases = Array.isArray(distRes.json()) ? distRes.json() : [];
  const schedule = schedRes.ok ? (schedRes.json() ?? {}) : {};
  const today = new Date().toISOString().slice(0, 10);

  const byMajor = new Map();
  for (const rel of releases) {
    const ver = String(rel?.version ?? "");
    const m = /^v(\d+)\./.exec(ver);
    if (!m) continue;
    const majorKey = `v${m[1]}`;
    if (!byMajor.has(majorKey)) {
      const sched = schedule[majorKey] ?? {};
      const eol = sched.end ?? null;
      const ltsStart = sched.lts ?? null;
      const maintStart = sched.maintenance ?? null;
      const isActiveEol = !eol || eol >= today;
      let phase = "current";
      if (eol && eol < today) phase = "eol";
      else if (maintStart && maintStart <= today) phase = "maintenance_lts";
      else if (ltsStart && ltsStart <= today) phase = "active_lts";
      byMajor.set(majorKey, {
        major: majorKey,
        latestVersion: ver,
        date: rel.date ?? null,
        ltsCodename: typeof rel.lts === "string" ? rel.lts : (sched.codename ?? null),
        phase,
        isSupported: isActiveEol,
        ltsStart,
        maintenanceStart: maintStart,
        eol,
        npm: rel.npm ?? null,
        v8: rel.v8 ?? null,
      });
    }
    if (byMajor.size >= Math.max(limit, 8)) break;
  }

  const linesList = [...byMajor.values()].slice(0, limit);
  const current = linesList.find((r) => r.phase === "current") ?? linesList[0] ?? null;
  const activeLts = linesList.find((r) => r.phase === "active_lts") ?? linesList.find((r) => Boolean(r.ltsCodename) && r.isSupported) ?? null;
  const maintenanceLts = linesList.filter((r) => r.phase === "maintenance_lts");

  const summaryLines = [
    "Node.js 官方发布线（来源：nodejs.org/dist/index.json + nodejs/Release schedule.json）：",
    activeLts
      ? `- 最新 Active LTS：${activeLts.latestVersion}（${activeLts.ltsCodename ?? "LTS"}，发布于 ${activeLts.date}，EOL ${activeLts.eol ?? "未知"}）`
      : "- Active LTS：未匹配",
    current
      ? `- 最新 Current：${current.latestVersion}（发布于 ${current.date}，EOL ${current.eol ?? "未知"}）`
      : "",
    ...maintenanceLts.map(
      (r) => `- Maintenance LTS：${r.latestVersion}（${r.ltsCodename ?? "LTS"}，发布于 ${r.date}，EOL ${r.eol ?? "未知"}）`,
    ),
    "",
    "近期大版本线：",
    ...linesList.map(
      (r) =>
        `- ${r.major}: ${r.latestVersion} [${r.phase}] date=${r.date}${r.ltsCodename ? ` lts=${r.ltsCodename}` : ""}${r.eol ? ` eol=${r.eol}` : ""}`,
    ),
  ].filter(Boolean);

  return {
    text: summaryLines.join("\n"),
    sources: [
      { url: "https://nodejs.org/dist/index.json", title: "Node.js Official Release Index" },
      { url: "https://nodejs.org/en/about/previous-releases", title: "Node.js Release Schedule" },
    ],
    data: { runtime: "nodejs", today, activeLts, current, maintenanceLts, lines: linesList },
  };
}

async function queryGo(limit, host, signal) {
  const res = await host.http.fetchPublic("https://go.dev/dl/?mode=json", {
    timeoutMs: 12_000,
    signal,
  });
  if (!res.ok) throw new Error(`Go release API 失败（HTTP ${res.status}）`);
  const items = (Array.isArray(res.json()) ? res.json() : []).slice(0, limit).map((r) => ({
    version: r.version,
    stable: Boolean(r.stable),
    fileCount: Array.isArray(r.files) ? r.files.length : 0,
  }));
  return {
    text: `Go 官方稳定发布：\n${items.map((r) => `- ${r.version} (${r.stable ? "stable" : "preview"})`).join("\n")}`,
    sources: [{ url: "https://go.dev/dl/", title: "Go Downloads & Releases" }],
    data: { runtime: "go", releases: items },
  };
}

async function queryEndOfLife(product, label, officialUrl, limit, host, signal) {
  const res = await host.http.fetchPublic(`https://endoflife.date/api/${product}.json`, {
    timeoutMs: 12_000,
    signal,
  });
  if (!res.ok) throw new Error(`endoflife.date/${product} 请求失败（HTTP ${res.status}）`);
  const rows = (Array.isArray(res.json()) ? res.json() : []).slice(0, limit).map((r) => ({
    cycle: String(r.cycle ?? ""),
    latest: String(r.latest ?? ""),
    releaseDate: r.releaseDate ?? null,
    latestReleaseDate: r.latestReleaseDate ?? null,
    eol: r.eol ?? null,
    lts: Boolean(r.lts),
  }));
  return {
    text: `${label} 发布线：\n${rows.map((r) => `- ${r.cycle}: latest=${r.latest} (${r.latestReleaseDate ?? r.releaseDate ?? ""})${r.lts ? " [LTS]" : ""} eol=${String(r.eol ?? "unknown")}`).join("\n")}`,
    sources: [
      { url: officialUrl, title: `${label} Official` },
      { url: `https://endoflife.date/${product}`, title: `endoflife.date/${product}` },
    ],
    data: { runtime: product, cycles: rows },
  };
}

async function queryGithubReleases(owner, repo, label, limit, host, signal) {
  const res = await host.http.fetchPublic(
    `https://api.github.com/repos/${owner}/${repo}/releases?per_page=${limit}`,
    {
      headers: { Accept: "application/vnd.github+json" },
      timeoutMs: 12_000,
      signal,
    },
  );
  if (!res.ok) throw new Error(`${label} GitHub Releases 失败（HTTP ${res.status}）`);
  const items = (Array.isArray(res.json()) ? res.json() : []).map((r) => ({
    tag: r.tag_name,
    name: r.name || r.tag_name,
    prerelease: Boolean(r.prerelease),
    publishedAt: isoDate(r.published_at),
    url: r.html_url,
  }));
  const latestStable = items.find((r) => !r.prerelease) ?? items[0] ?? null;
  return {
    text: `${label} 最新发布：${latestStable ? `${latestStable.tag} (${latestStable.publishedAt})` : "无"}\n${items.map((r) => `- ${r.tag}${r.prerelease ? " [pre]" : ""} (${r.publishedAt ?? ""})`).join("\n")}`,
    sources: items.slice(0, 3).map((r) => ({ url: r.url, title: `${label} ${r.tag}` })),
    data: { runtime: label.toLowerCase(), latestStable, releases: items },
  };
}

async function lookupNpm(name, host, signal) {
  const encoded = encodeURIComponent(name);
  const [metaRes, dlRes] = await Promise.all([
    host.http.fetchPublic(`https://registry.npmjs.org/${encoded}`, {
      headers: { Accept: "application/vnd.npm.install-v1+json" },
      timeoutMs: 10_000,
      maxBytes: 2 * 1024 * 1024,
      signal,
    }),
    host.http.fetchPublic(`https://api.npmjs.org/downloads/point/last-week/${encoded}`, {
      timeoutMs: 8_000,
      signal,
    }),
  ]);
  if (!metaRes.ok) {
    return { name, ok: false, error: `HTTP ${metaRes.status}` };
  }
  const meta = metaRes.json() ?? {};
  const distTags = meta["dist-tags"] ?? {};
  const latestVer = distTags.latest ?? null;
  const latestPkg = latestVer && meta.versions ? meta.versions[latestVer] : null;
  const downloadsLastWeek = dlRes.ok ? (dlRes.json()?.downloads ?? null) : null;
  const deps = latestPkg?.dependencies ? Object.keys(latestPkg.dependencies).length : 0;
  return {
    name,
    ok: true,
    ecosystem: "npm",
    latest: latestVer,
    distTags,
    modified: isoDate(meta.modified),
    downloadsLastWeek,
    dependencyCount: deps,
    engines: latestPkg?.engines ?? null,
    deprecated: latestPkg?.deprecated ?? null,
    url: `https://www.npmjs.com/package/${name}`,
  };
}

async function lookupPypi(name, host, signal) {
  const res = await host.http.fetchPublic(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, {
    timeoutMs: 10_000,
    maxBytes: 2 * 1024 * 1024,
    signal,
  });
  if (!res.ok) return { name, ok: false, error: `HTTP ${res.status}` };
  const data = res.json() ?? {};
  const info = data.info ?? {};
  const latestUrls = Array.isArray(data.urls) ? data.urls : [];
  const uploadedAt = latestUrls[0]?.upload_time_iso_8601 ?? null;
  return {
    name: info.name ?? name,
    ok: true,
    ecosystem: "pypi",
    latest: info.version ?? null,
    publishedAt: isoDate(uploadedAt),
    requiresPython: info.requires_python ?? null,
    license: info.license ? String(info.license).slice(0, 80) : null,
    summary: String(info.summary ?? "").slice(0, 200),
    repoUrl: info.project_urls?.Source ?? info.project_urls?.Repository ?? info.home_page ?? null,
    url: info.package_url ?? `https://pypi.org/project/${name}/`,
  };
}

async function lookupCrates(name, host, signal) {
  const res = await host.http.fetchPublic(
    `https://crates.io/api/v1/crates/${encodeURIComponent(name)}`,
    {
      headers: { Accept: "application/json" },
      timeoutMs: 10_000,
      signal,
    },
  );
  if (!res.ok) return { name, ok: false, error: `HTTP ${res.status}` };
  const c = res.json()?.crate ?? {};
  return {
    name: c.name ?? name,
    ok: true,
    ecosystem: "crates",
    latest: c.max_stable_version ?? c.max_version ?? null,
    updatedAt: isoDate(c.updated_at),
    downloads: c.downloads ?? null,
    recentDownloads: c.recent_downloads ?? null,
    description: String(c.description ?? "").slice(0, 200),
    repoUrl: normalizeRepoUrl(c.repository),
    url: `https://crates.io/crates/${name}`,
  };
}

async function lookupJsr(name, host, signal) {
  const clean = name.startsWith("@") ? name : `@std/${name}`;
  const parts = clean.split("/");
  if (parts.length !== 2) return { name, ok: false, error: "JSR 包名格式应为 @scope/name" };
  const res = await host.http.fetchPublic(`https://jsr.io/${parts[0]}/${parts[1]}/meta.json`, {
    timeoutMs: 10_000,
    signal,
  });
  if (!res.ok) return { name: clean, ok: false, error: `HTTP ${res.status}` };
  const data = res.json() ?? {};
  return {
    name: clean,
    ok: true,
    ecosystem: "jsr",
    latest: data.latest ?? null,
    versionCount: data.versions ? Object.keys(data.versions).length : 0,
    url: `https://jsr.io/${clean}`,
  };
}

export async function check(host) {
  try {
    const res = await host.http.fetchPublic("https://registry.npmjs.org/-/ping", { timeoutMs: 8_000 });
    return res.ok
      ? { status: "ok", summary: "官方包仓库与运行时发布源可达（免 API Key）" }
      : { status: "limited", summary: `npm registry 返回 HTTP ${res.status}` };
  } catch (err) {
    return { status: "unavailable", summary: err instanceof Error ? err.message : "连接失败" };
  }
}

export async function call(toolName, args, host, context) {
  const signal = context?.signal;

  if (toolName === "runtime_release_info") {
    const rawRuntime = String(args.runtime ?? "").trim().toLowerCase();
    const runtimeAliases = {
      nodejs: "nodejs",
      node: "nodejs",
      "node.js": "nodejs",
      python: "python",
      py: "python",
      python3: "python",
      go: "go",
      golang: "go",
      rust: "rust",
      bun: "bun",
      deno: "deno",
    };
    const runtime = runtimeAliases[rawRuntime] ?? rawRuntime;
    const limit = Math.max(1, Math.min(15, Number(args.limit ?? 6)));
    return cachedFetch(`runtime:${runtime}:${limit}`, CACHE_TTL_MS, async () => {
      if (runtime === "nodejs") return queryNodejs(limit, host, signal);
      if (runtime === "go") return queryGo(limit, host, signal);
      if (runtime === "python") {
        return queryEndOfLife("python", "Python", "https://www.python.org/downloads/", limit, host, signal);
      }
      if (runtime === "rust") return queryGithubReleases("rust-lang", "rust", "Rust", limit, host, signal);
      if (runtime === "bun") return queryGithubReleases("oven-sh", "bun", "Bun", limit, host, signal);
      if (runtime === "deno") return queryGithubReleases("denoland", "deno", "Deno", limit, host, signal);
      throw new Error(`Unsupported runtime: ${runtime}`);
    });
  }

  if (toolName === "pkg_registry_lookup") {
    const ecosystem = String(args.ecosystem ?? "").toLowerCase();
    const uniqueNames = [...new Set((args.names ?? []).map((n) => String(n ?? "").trim()).filter(Boolean))].slice(0, 6);
    if (!uniqueNames.length) {
      return { text: "names 不能为空", sources: [], data: { isError: true, error: "empty_names" } };
    }
    const fetcher =
      ecosystem === "npm"
        ? lookupNpm
        : ecosystem === "pypi"
          ? lookupPypi
          : ecosystem === "crates"
            ? lookupCrates
            : ecosystem === "jsr"
              ? lookupJsr
              : null;
    if (!fetcher) throw new Error(`Unsupported ecosystem: ${ecosystem}`);

    const results = await Promise.all(
      uniqueNames.map((name) =>
        cachedFetch(`pkg:${ecosystem}:${name}`, CACHE_TTL_MS, () => fetcher(name, host, signal)).catch((err) => ({
          name,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })),
      ),
    );
    const lines = results.map((r) => {
      if (!r.ok) return `- ${r.name}: 查询失败（${r.error}）`;
      const parts = [
        `${r.name}@${r.latest ?? "?"}`,
        r.publishedAt || r.modified || r.updatedAt ? `更新=${r.publishedAt ?? r.modified ?? r.updatedAt}` : "",
        typeof r.downloadsLastWeek === "number" ? `周下载=${r.downloadsLastWeek.toLocaleString("en-US")}` : "",
        typeof r.recentDownloads === "number" ? `近90天下载=${r.recentDownloads.toLocaleString("en-US")}` : "",
        typeof r.dependencyCount === "number" ? `直接依赖=${r.dependencyCount}` : "",
        r.requiresPython ? `python=${r.requiresPython}` : "",
        r.summary || r.description ? `— ${r.summary ?? r.description}` : "",
      ].filter(Boolean);
      return `- ${parts.join(" · ")}`;
    });
    return {
      text: `${ecosystem} 批量查询结果：\n${lines.join("\n")}`,
      sources: results.filter((r) => r.ok && r.url).map((r) => ({ url: r.url, title: `${r.name} (${ecosystem})` })),
      data: { ecosystem, packages: results },
    };
  }

  throw new Error(`Unsupported dev-registry tool: ${toolName}`);
}
