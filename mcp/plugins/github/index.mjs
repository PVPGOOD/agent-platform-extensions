export const manifest = {
  schemaVersion: 1,
  id: "github",
  name: "GitHub MCP（只读查询 + 沙箱开 PR）",
  navLabel: "GitHub",
  icon: "git-branch",
  description:
    "按 Toolset 分组提供 GitHub 只读查询与高密度复合工具（repos含目录树与批量读文件 / search / issues / pull_requests / actions），Token 由宿主 CredentialVault 托管并支持匿名公开回退。",
  category: "research",
  defaultEnabled: false,
  secretSlots: [
    {
      slot: "github.token",
      label: "GitHub Personal Access Token（可选）",
      description: "Fine-grained PAT；代码搜索与沙箱开 PR 需配置 Token。",
      placeholder: "github_pat_... 或 ghp_...",
      allowedOrigins: ["https://api.github.com"],
      headerName: "Authorization",
      headerPrefix: "Bearer ",
    },
  ],
  toolsets: [
    { id: "repos", label: "仓库与文件 (repos)", defaultEnabled: true },
    { id: "search", label: "跨库与代码搜索 (search)", defaultEnabled: true },
    { id: "issues", label: "议题与评论 (issues)", defaultEnabled: true },
    { id: "pull_requests", label: "PR 与改动 (pull_requests)", defaultEnabled: true },
    { id: "actions", label: "Actions 工作流 (actions)", defaultEnabled: true },
    { id: "write", label: "受控写操作（仅 owner / 沙箱 PR 桥接）", defaultEnabled: false },
  ],
  tools: [
    {
      name: "github_list_repos",
      toolset: "repos",
      description: "列出指定 GitHub 组织或用户下的公开仓库列表。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          type: { type: "string", enum: ["auto", "org", "user"], default: "auto" },
          limit: { type: "integer", minimum: 1, maximum: 100, default: 30 },
        },
      },
    },
    {
      name: "github_repo_info",
      toolset: "repos",
      description: "获取 GitHub 仓库详细信息、语言分布与 README 摘要。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          includeReadme: { type: "boolean", default: true },
        },
      },
    },
    {
      name: "github_repo_digest",
      toolset: "repos",
      description: "并发拉取仓库定位、语言、近提交节奏与最新 Release 全景摘要。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          recentCommits: { type: "integer", minimum: 5, maximum: 50, default: 15 },
        },
      },
    },
    {
      name: "github_repo_tree",
      toolset: "repos",
      description:
        "一次拉取 GitHub 仓库递归骨架目录树（替代逐层 github_get_file_contents 探路），默认过滤测试与锁文件噪声；可按 pathPrefix 与 maxDepth 聚焦核心源码目录。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          ref: { type: "string", maxLength: 120 },
          pathPrefix: { type: "string", maxLength: 300 },
          maxDepth: { type: "integer", minimum: 1, maximum: 8, default: 4 },
          maxEntries: { type: "integer", minimum: 20, maximum: 300, default: 120 },
          includeTests: { type: "boolean", default: false },
        },
      },
    },
    {
      name: "github_batch_get_files",
      toolset: "repos",
      description:
        "一次并发批量读取同一仓库的多个关键源码/配置文件（最多 8 个路径，支持 focus 关键词切片），单个预测路径不存在不会影响其余文件返回；优先替代多次单文件 github_get_file_contents。",
      requiredRole: "member",
      risk: "read",
      timeoutMs: 25_000,
      inputSchema: {
        type: "object",
        required: ["owner", "repo", "paths"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          paths: {
            type: "array",
            maxItems: 8,
            items: { type: "string" },
          },
          ref: { type: "string", maxLength: 120 },
          focus: { type: "string", maxLength: 160 },
          maxCharsPerFile: { type: "integer", minimum: 400, maximum: 8000, default: 3200 },
        },
      },
    },
    {
      name: "github_get_file_contents",
      toolset: "repos",
      description: "读取 GitHub 仓库目录列表或文本文件内容（支持行范围）。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          path: { type: "string", maxLength: 400, default: "" },
          ref: { type: "string", maxLength: 120 },
          startLine: { type: "integer", minimum: 1, maximum: 200_000 },
          endLine: { type: "integer", minimum: 1, maximum: 200_000 },
        },
      },
    },
    {
      name: "github_list_branches",
      toolset: "repos",
      description: "列出 GitHub 仓库分支列表与最新 SHA。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          limit: { type: "integer", minimum: 1, maximum: 100, default: 30 },
        },
      },
    },
    {
      name: "github_repo_commits",
      toolset: "repos",
      description: "列出 GitHub 仓库或指定文件路径的 commit 记录与作者统计。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          branch: { type: "string", maxLength: 120 },
          path: { type: "string", maxLength: 400 },
          author: { type: "string", maxLength: 120 },
          since: { type: "string", maxLength: 30 },
          until: { type: "string", maxLength: 30 },
          maxCommits: { type: "integer", minimum: 1, maximum: 100, default: 30 },
        },
      },
    },
    {
      name: "github_get_commit",
      toolset: "repos",
      description: "查看指定 commit 的提交信息、增删行数与改动文件。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo", "sha"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          sha: { type: "string", minLength: 1, maxLength: 120 },
          includePatch: { type: "boolean", default: true },
        },
      },
    },
    {
      name: "github_list_releases",
      toolset: "repos",
      description: "列出 GitHub 仓库 Release 发布记录与更新日志。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          limit: { type: "integer", minimum: 1, maximum: 30, default: 10 },
        },
      },
    },
    {
      name: "github_search_repositories",
      toolset: "search",
      description: "按关键词搜索 GitHub 公开仓库。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["query"],
        properties: {
          query: { type: "string", minLength: 1, maxLength: 256 },
          sort: { type: "string", enum: ["stars", "forks", "updated"] },
          limit: { type: "integer", minimum: 1, maximum: 30, default: 10 },
        },
      },
    },
    {
      name: "github_search_code",
      toolset: "search",
      description: "在 GitHub 上按代码关键词检索文件路径（需配置 Token）。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["query"],
        properties: {
          query: { type: "string", minLength: 1, maxLength: 256 },
          limit: { type: "integer", minimum: 1, maximum: 30, default: 10 },
        },
      },
    },
    {
      name: "github_list_issues",
      toolset: "issues",
      description: "列出 GitHub 仓库 Issue 列表（自动排除 PR）。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          state: { type: "string", enum: ["open", "closed", "all"], default: "open" },
          labels: { type: "string", maxLength: 200 },
          sort: { type: "string", enum: ["created", "updated", "comments"], default: "updated" },
          limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
        },
      },
    },
    {
      name: "github_get_issue",
      toolset: "issues",
      description: "获取指定 Issue 完整正文与评论。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo", "issueNumber"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          issueNumber: { type: "integer", minimum: 1 },
          includeComments: { type: "boolean", default: true },
        },
      },
    },
    {
      name: "github_list_pull_requests",
      toolset: "pull_requests",
      description: "列出 GitHub 仓库 Pull Request 列表。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          state: { type: "string", enum: ["open", "closed", "all"], default: "open" },
          base: { type: "string", maxLength: 120 },
          sort: { type: "string", enum: ["created", "updated", "popularity"], default: "updated" },
          limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
        },
      },
    },
    {
      name: "github_get_pull_request",
      toolset: "pull_requests",
      description: "获取指定 Pull Request 详情、改动文件与精简 diff。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo", "pullNumber"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          pullNumber: { type: "integer", minimum: 1 },
          includeFiles: { type: "boolean", default: true },
          includePatch: { type: "boolean", default: true },
          includeComments: { type: "boolean", default: true },
        },
      },
    },
    {
      name: "github_list_workflows",
      toolset: "actions",
      description: "列出 GitHub Actions 工作流定义。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          limit: { type: "integer", minimum: 1, maximum: 50, default: 30 },
        },
      },
    },
    {
      name: "github_list_workflow_runs",
      toolset: "actions",
      description: "查看最近的 GitHub Actions 工作流运行记录。",
      requiredRole: "member",
      risk: "read",
      inputSchema: {
        type: "object",
        required: ["owner", "repo"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          workflowId: { type: "string", maxLength: 120 },
          branch: { type: "string", maxLength: 120 },
          status: { type: "string", enum: ["completed", "in_progress", "queued", "failure", "success", "cancelled"] },
          limit: { type: "integer", minimum: 1, maximum: 30, default: 15 },
        },
      },
    },
    {
      name: "github_create_pull_request",
      toolset: "write",
      description: "创建 Pull Request（仅供宿主机沙箱桥接调用，需配置带写权限的 Token）。",
      requiredRole: "owner",
      risk: "write",
      inputSchema: {
        type: "object",
        required: ["owner", "repo", "title", "body", "head", "base"],
        properties: {
          owner: { type: "string", minLength: 1, maxLength: 100 },
          repo: { type: "string", minLength: 1, maxLength: 120 },
          title: { type: "string", minLength: 1, maxLength: 240 },
          body: { type: "string", maxLength: 20_000 },
          head: { type: "string", minLength: 1, maxLength: 120 },
          base: { type: "string", minLength: 1, maxLength: 120 },
          draft: { type: "boolean", default: false },
        },
      },
    },
  ],
};

const API = "https://api.github.com";

function headers(accept = "application/vnd.github+json") {
  return { Accept: accept, "X-GitHub-Api-Version": "2022-11-28" };
}

async function ghGet(path, host, signal, accept) {
  const url = `${API}${path}`;
  if (host.vault.hasSecret("github.token")) {
    return host.vault.fetchWithSecret("github.token", url, {
      headers: headers(accept),
      timeoutMs: 15_000,
      signal,
    });
  }
  return host.http.fetchPublic(url, { headers: headers(accept), timeoutMs: 15_000, signal });
}

export async function check(host) {
  try {
    const res = await ghGet("/rate_limit", host);
    const hasToken = host.vault.hasSecret("github.token");
    if (!res.ok) {
      return {
        status: res.status === 401 ? "auth" : res.status === 403 ? "limited" : "unavailable",
        summary: `GitHub API 返回 HTTP ${res.status}`,
      };
    }
    const core = res.json()?.resources?.core;
    const rem = core?.remaining;
    const lim = core?.limit;
    return {
      status: rem === 0 ? "limited" : "ok",
      summary: `${rem ?? "?"} / ${lim ?? "?"} · ${hasToken ? "已配置 Token" : "匿名公开 API"}`,
    };
  } catch (err) {
    return { status: "unavailable", summary: err instanceof Error ? err.message : "连接失败" };
  }
}

function ghError(message, status) {
  return {
    text: message,
    sources: [],
    data: { isError: true, error: message, ...(status !== undefined ? { status } : {}) },
  };
}

const TREE_NOISE_RE =
  /(?:^|\/)(?:node_modules|dist|build|coverage|\.git|\.github\/workflows|\.vscode|vendor|__snapshots__|fixtures)(?:\/|$)|(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|\.min\.(?:js|css)|\.map|\.(?:png|jpe?g|gif|webp|ico|svg|woff2?|ttf|eot|pdf|zip|gz))$/i;
const TREE_TEST_RE =
  /(?:^|\/)(?:tests?|__tests__|e2e|benchmarks?|examples?|demos?)(?:\/|$)|\.(?:test|spec)\.[^/]+$/i;

function sanitizeRepoPath(rawPath) {
  return String(rawPath ?? "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .split("/")
    .filter((s) => s && s !== "." && s !== "..")
    .join("/");
}

function sliceFileText(rawText, maxChars, focus, host) {
  if (focus && host?.text?.findFocus) {
    const hit = host.text.findFocus(rawText, focus);
    if (hit) {
      const start = Math.max(0, hit.index - Math.floor(maxChars / 4));
      const end = Math.min(rawText.length, start + maxChars);
      return {
        focusMatched: true,
        truncated: start > 0 || end < rawText.length,
        content: `${start > 0 ? "...(truncated)\n" : ""}${rawText.slice(start, end)}${end < rawText.length ? "\n...(truncated)" : ""}`,
      };
    }
  }
  return {
    focusMatched: false,
    truncated: rawText.length > maxChars,
    content: rawText.slice(0, maxChars),
  };
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

export async function call(toolName, args, host, context) {
  const signal = context?.signal;
  const enc = encodeURIComponent;

  if (toolName === "github_create_pull_request") {
    const res = await host.vault.fetchWithSecret(
      "github.token",
      `${API}/repos/${enc(args.owner)}/${enc(args.repo)}/pulls`,
      {
        method: "POST",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify({
          title: args.title,
          body: args.body,
          head: args.head,
          base: args.base,
          draft: Boolean(args.draft),
        }),
        timeoutMs: 20_000,
        signal,
      },
    );
    if (!res.ok) {
      return ghError(`创建 GitHub PR 失败（HTTP ${res.status}）: ${res.text.slice(0, 300)}`, res.status);
    }
    const data = res.json();
    const out = {
      number: Number(data.number),
      title: String(data.title),
      htmlUrl: String(data.html_url),
      draft: Boolean(data.draft),
      state: String(data.state),
    };
    return { text: `已创建 PR #${out.number}: ${out.htmlUrl}`, sources: [{ url: out.htmlUrl, title: out.title }], data: out };
  }

  if (toolName === "github_list_repos") {
    const limit = args.limit ?? 30;
    const endpoint =
      args.type === "user"
        ? `/users/${enc(args.owner)}/repos?sort=pushed&per_page=${limit}`
        : `/orgs/${enc(args.owner)}/repos?sort=pushed&per_page=${limit}`;
    let res = await ghGet(endpoint, host, signal);
    if (!res.ok && res.status === 404 && args.type !== "org" && args.type !== "user") {
      res = await ghGet(`/users/${enc(args.owner)}/repos?sort=pushed&per_page=${limit}`, host, signal);
    }
    if (!res.ok) return ghError(`读取仓库列表失败（HTTP ${res.status}）`, res.status);
    const repos = (res.json() ?? []).slice(0, limit).map((r) => ({
      fullName: r.full_name,
      description: r.description ?? "",
      language: r.language ?? null,
      stars: r.stargazers_count ?? 0,
      pushedAt: r.pushed_at ?? null,
      htmlUrl: r.html_url,
    }));
    return {
      text: repos.map((r) => `- ${r.fullName} (★${r.stars}) ${r.description}`).join("\n"),
      sources: repos.map((r) => ({ url: r.htmlUrl, title: r.fullName, snippet: r.description })),
      data: repos,
    };
  }

  if (toolName === "github_repo_info") {
    const [repoRes, langRes, readmeRes] = await Promise.all([
      ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}`, host, signal),
      ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}/languages`, host, signal),
      args.includeReadme !== false
        ? ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}/readme`, host, signal)
        : Promise.resolve(null),
    ]);
    if (!repoRes.ok) return ghError(`获取仓库信息失败（HTTP ${repoRes.status}）`, repoRes.status);
    const repo = repoRes.json();
    const readme =
      readmeRes?.ok && readmeRes.json()?.encoding === "base64"
        ? Buffer.from(readmeRes.json().content, "base64").toString("utf8").slice(0, 4000)
        : "";
    const out = {
      fullName: repo.full_name,
      description: repo.description ?? "",
      defaultBranch: repo.default_branch,
      createdAt: repo.created_at ?? null,
      pushedAt: repo.pushed_at ?? null,
      archived: Boolean(repo.archived),
      stars: repo.stargazers_count,
      forks: repo.forks_count,
      openIssues: repo.open_issues_count,
      languages: langRes.ok ? langRes.json() : {},
      htmlUrl: repo.html_url,
      readme,
    };
    return {
      text: `${out.fullName} (★${out.stars} / ${out.defaultBranch})\n${out.description}\n\n${readme.slice(0, 1500)}`,
      sources: [{ url: out.htmlUrl, title: out.fullName, snippet: out.description }],
      data: out,
    };
  }

  if (toolName === "github_repo_digest") {
    const base = `/repos/${enc(args.owner)}/${enc(args.repo)}`;
    const [repoRes, commitsRes, relRes] = await Promise.all([
      ghGet(base, host, signal),
      ghGet(`${base}/commits?per_page=${args.recentCommits ?? 15}`, host, signal),
      ghGet(`${base}/releases?per_page=3`, host, signal),
    ]);
    if (!repoRes.ok) return ghError(`获取仓库摘要失败（HTTP ${repoRes.status}）`, repoRes.status);
    const repo = repoRes.json();
    const commits = commitsRes.ok ? (commitsRes.json() ?? []).slice(0, 10) : [];
    const latestRel = relRes.ok ? (relRes.json() ?? [])[0] : null;
    const summary = {
      fullName: repo.full_name,
      description: repo.description ?? "",
      stars: repo.stargazers_count,
      defaultBranch: repo.default_branch,
      latestRelease: latestRel ? { tag: latestRel.tag_name, publishedAt: latestRel.published_at } : null,
      recentCommits: commits.map((c) => ({
        sha: String(c.sha ?? "").slice(0, 7),
        message: String(c.commit?.message ?? "").split("\n")[0],
        date: c.commit?.author?.date ?? null,
      })),
    };
    return {
      text: `${summary.fullName} (★${summary.stars})\n${summary.description}\n最新 Release: ${summary.latestRelease?.tag ?? "无"}\n最近提交:\n${summary.recentCommits.map((c) => `- ${c.sha} ${c.message}`).join("\n")}`,
      sources: [{ url: repo.html_url, title: repo.full_name, snippet: repo.description ?? "" }],
      data: summary,
    };
  }

  if (toolName === "github_repo_tree") {
    const owner = enc(args.owner);
    const repo = enc(args.repo);
    let treeRef = typeof args.ref === "string" && args.ref.trim() ? args.ref.trim() : "HEAD";
    let res = await ghGet(`/repos/${owner}/${repo}/git/trees/${enc(treeRef)}?recursive=1`, host, signal);
    if (!res.ok && treeRef === "HEAD") {
      const repoRes = await ghGet(`/repos/${owner}/${repo}`, host, signal);
      if (repoRes.ok) {
        const defBranch = repoRes.json()?.default_branch;
        if (defBranch) {
          treeRef = String(defBranch);
          res = await ghGet(`/repos/${owner}/${repo}/git/trees/${enc(treeRef)}?recursive=1`, host, signal);
        }
      }
    }
    if (!res.ok) return ghError(`读取仓库目录树失败（HTTP ${res.status}）`, res.status);
    const payload = res.json();
    const prefix = sanitizeRepoPath(args.pathPrefix ?? "");
    const prefixSlash = prefix ? `${prefix}/` : "";
    const maxDepth = Math.max(1, Math.min(8, Number(args.maxDepth ?? 4)));
    const maxEntries = Math.max(20, Math.min(300, Number(args.maxEntries ?? 120)));
    const includeTests = Boolean(args.includeTests);

    const matched = [];
    for (const item of payload?.tree ?? []) {
      const itemPath = String(item?.path ?? "");
      if (!itemPath) continue;
      if (prefix && itemPath !== prefix && !itemPath.startsWith(prefixSlash)) continue;
      const rel = prefix ? (itemPath === prefix ? "" : itemPath.slice(prefixSlash.length)) : itemPath;
      if (!rel) continue;
      const depth = rel.split("/").length;
      if (depth > maxDepth) continue;
      if (TREE_NOISE_RE.test(itemPath)) continue;
      if (!includeTests && TREE_TEST_RE.test(itemPath)) continue;
      matched.push({
        path: itemPath,
        type: item.type === "tree" ? "dir" : "file",
        ...(typeof item.size === "number" ? { size: item.size } : {}),
      });
    }
    const priority = (p) => {
      if (/^(?:README|package\.json|Cargo\.toml|pyproject\.toml|go\.mod)/i.test(p)) return 0;
      if (/^(?:src|lib|packages|core|internal)\//i.test(p)) return 1;
      return 2;
    };
    matched.sort((a, b) => {
      const pa = priority(a.path);
      const pb = priority(b.path);
      if (pa !== pb) return pa - pb;
      return a.path.localeCompare(b.path);
    });
    const shown = matched.slice(0, maxEntries);
    const lines = [
      `${args.owner}/${args.repo} (${treeRef})${prefix ? ` prefix=${prefix}` : ""} · 展示 ${shown.length}/${matched.length} 项${payload?.truncated ? "（GitHub Tree API 已截断）" : ""}`,
      ...shown.map((e) => `${e.type === "dir" ? "[dir] " : "[file]"} ${e.path}${e.size ? ` (${e.size}B)` : ""}`),
    ];
    return {
      text: lines.join("\n"),
      sources: [{ url: `https://github.com/${args.owner}/${args.repo}`, title: `${args.owner}/${args.repo} tree` }],
      data: {
        ref: treeRef,
        pathPrefix: prefix,
        apiTruncated: Boolean(payload?.truncated),
        totalMatched: matched.length,
        shown: shown.length,
        entries: shown,
      },
    };
  }

  if (toolName === "github_batch_get_files") {
    const rawPaths = Array.isArray(args.paths) ? args.paths : [];
    const uniquePaths = [...new Set(rawPaths.map(sanitizeRepoPath).filter(Boolean))].slice(0, 8);
    if (!uniquePaths.length) {
      return ghError("paths 不能为空，至少传入 1 个相对文件路径");
    }
    const maxCharsPerFile = Math.max(400, Math.min(8000, Number(args.maxCharsPerFile ?? 3200)));
    const focus = typeof args.focus === "string" && args.focus.trim() ? args.focus.trim() : undefined;
    const query = args.ref ? `?ref=${enc(args.ref)}` : "";

    const results = await runWithConcurrency(uniquePaths, 4, async (relPath) => {
      const encodedPath = relPath.split("/").map(enc).join("/");
      const res = await ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}/contents/${encodedPath}${query}`, host, signal);
      if (!res.ok) {
        return { path: relPath, ok: false, status: res.status, error: `HTTP ${res.status}` };
      }
      const data = res.json();
      if (Array.isArray(data)) {
        const entries = data.slice(0, 40).map((e) => `${e.type === "dir" ? "[dir]" : "[file]"} ${e.path}`);
        return {
          path: relPath,
          ok: true,
          kind: "dir",
          content: entries.join("\n"),
          htmlUrl: `https://github.com/${args.owner}/${args.repo}/tree/${args.ref || "HEAD"}/${relPath}`,
        };
      }
      const raw = data?.encoding === "base64" ? Buffer.from(data.content, "base64").toString("utf8") : String(data?.content ?? "");
      const totalLines = raw.split(/\r?\n/).length;
      const sliced = sliceFileText(raw, maxCharsPerFile, focus, host);
      return {
        path: relPath,
        ok: true,
        kind: "file",
        totalLines,
        ...sliced,
        htmlUrl: data?.html_url ?? null,
      };
    });

    const okFiles = results.filter((r) => r.ok);
    const failedFiles = results.filter((r) => !r.ok);
    const blocks = results.map((r) => {
      if (!r.ok) return `=== [MISS] ${r.path} (${r.error}) ===`;
      const meta = r.kind === "dir" ? "dir" : `${r.totalLines} lines${r.focusMatched ? ", focus-hit" : ""}${r.truncated ? ", truncated" : ""}`;
      return `=== ${r.path} (${meta}) ===\n${r.content}`;
    });
    return {
      text: `批量读取 ${args.owner}/${args.repo}：成功 ${okFiles.length}/${results.length}${failedFiles.length ? `（未命中 ${failedFiles.length} 个）` : ""}\n\n${blocks.join("\n\n")}`,
      sources: okFiles
        .filter((f) => f.htmlUrl)
        .map((f) => ({ url: f.htmlUrl, title: `${args.owner}/${args.repo}/${f.path}` })),
      data: {
        owner: args.owner,
        repo: args.repo,
        fetched: okFiles.length,
        failed: failedFiles.length,
        files: results,
      },
    };
  }

  if (toolName === "github_get_file_contents") {
    const safePath = String(args.path ?? "").replace(/^\/+/, "").split("/").filter((s) => s && s !== "..").map(enc).join("/");
    const query = args.ref ? `?ref=${enc(args.ref)}` : "";
    const res = await ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}/contents/${safePath}${query}`, host, signal);
    if (!res.ok) return ghError(`读取路径失败（HTTP ${res.status}）：${safePath || "/"}`, res.status);
    const data = res.json();
    if (Array.isArray(data)) {
      const entries = data.map((e) => ({ name: e.name, path: e.path, type: e.type, size: e.size }));
      return { text: entries.map((e) => `${e.type === "dir" ? "[dir]" : "[file]"} ${e.path}`).join("\n"), sources: [], data: entries };
    }
    const raw = data?.encoding === "base64" ? Buffer.from(data.content, "base64").toString("utf8") : String(data?.content ?? "");
    const lines = raw.split(/\r?\n/);
    const start = Math.max(1, args.startLine ?? 1);
    const end = Math.min(lines.length, args.endLine ?? lines.length);
    const sliced = lines.slice(start - 1, end).join("\n").slice(0, 12_000);
    return {
      text: sliced,
      sources: data?.html_url ? [{ url: data.html_url, title: safePath || "/" }] : [],
      data: { path: safePath, totalLines: lines.length, startLine: start, endLine: end, content: sliced },
    };
  }

  if (toolName === "github_list_branches") {
    const res = await ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}/branches?per_page=${args.limit ?? 30}`, host, signal);
    if (!res.ok) return ghError(`获取分支失败（HTTP ${res.status}）`, res.status);
    const items = (res.json() ?? []).map((b) => ({ name: b.name, sha: String(b.commit?.sha ?? "").slice(0, 7), protected: Boolean(b.protected) }));
    return { text: items.map((b) => `- ${b.name} (${b.sha})${b.protected ? " [protected]" : ""}`).join("\n"), sources: [], data: items };
  }

  if (toolName === "github_repo_commits") {
    const p = new URLSearchParams({ per_page: String(Math.min(100, args.maxCommits ?? 30)) });
    if (args.branch) p.set("sha", args.branch);
    if (args.path) p.set("path", String(args.path).replace(/^\/+/, ""));
    if (args.author) p.set("author", String(args.author).trim());
    if (args.since) p.set("since", args.since);
    if (args.until) p.set("until", args.until);
    const res = await ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}/commits?${p}`, host, signal);
    if (!res.ok) return ghError(`获取提交记录失败（HTTP ${res.status}）`, res.status);
    const items = (res.json() ?? []).map((c) => ({
      sha: String(c.sha ?? "").slice(0, 7),
      author: c.commit?.author?.name ?? c.author?.login ?? "unknown",
      date: c.commit?.author?.date ?? null,
      message: String(c.commit?.message ?? "").split("\n")[0],
      htmlUrl: c.html_url,
    }));
    return {
      text: items.map((c) => `- ${c.sha} ${c.author} (${c.date?.slice(0, 10) ?? ""}): ${c.message}`).join("\n"),
      sources: items.slice(0, 5).map((c) => ({ url: c.htmlUrl, title: `${c.sha} ${c.message}` })),
      data: items,
    };
  }

  if (toolName === "github_get_commit") {
    const res = await ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}/commits/${enc(args.sha)}`, host, signal);
    if (!res.ok) return ghError(`获取 commit 失败（HTTP ${res.status}）`, res.status);
    const c = res.json();
    const files = (c.files ?? []).slice(0, 30).map((f) => ({
      filename: f.filename,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      ...(args.includePatch !== false && f.patch ? { patch: String(f.patch).slice(0, 1000) } : {}),
    }));
    return {
      text: `${String(c.sha).slice(0, 7)} ${c.commit?.message ?? ""}\n文件数: ${files.length}`,
      sources: c.html_url ? [{ url: c.html_url, title: String(c.sha).slice(0, 7) }] : [],
      data: { sha: c.sha, message: c.commit?.message, stats: c.stats, files },
    };
  }

  if (toolName === "github_list_releases") {
    const res = await ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}/releases?per_page=${args.limit ?? 10}`, host, signal);
    if (!res.ok) return ghError(`获取 Releases 失败（HTTP ${res.status}）`, res.status);
    const items = (res.json() ?? []).map((r) => ({
      tagName: r.tag_name,
      name: r.name,
      publishedAt: r.published_at,
      body: String(r.body ?? "").slice(0, 4000),
      htmlUrl: r.html_url,
    }));
    return {
      text: items.map((r) => `- ${r.tagName} (${r.publishedAt?.slice(0, 10) ?? ""})`).join("\n"),
      sources: items.map((r) => ({ url: r.htmlUrl, title: r.tagName })),
      data: { releases: items },
    };
  }

  if (toolName === "github_search_repositories") {
    const p = new URLSearchParams({ q: args.query, per_page: String(args.limit ?? 10) });
    if (args.sort) p.set("sort", args.sort);
    const res = await ghGet(`/search/repositories?${p}`, host, signal);
    if (!res.ok) return ghError(`搜索仓库失败（HTTP ${res.status}）`, res.status);
    const items = (res.json()?.items ?? []).map((r) => ({
      fullName: r.full_name,
      description: r.description ?? "",
      stars: r.stargazers_count ?? 0,
      htmlUrl: r.html_url,
    }));
    return {
      text: items.map((r, i) => `${i + 1}. ${r.fullName} (★${r.stars}) ${r.description}`).join("\n"),
      sources: items.map((r) => ({ url: r.htmlUrl, title: r.fullName, snippet: r.description })),
      data: items,
    };
  }

  if (toolName === "github_search_code") {
    const p = new URLSearchParams({ q: args.query, per_page: String(args.limit ?? 10) });
    const res = await ghGet(`/search/code?${p}`, host, signal, "application/vnd.github.text-match+json");
    if (!res.ok) {
      return ghError(`代码搜索失败（HTTP ${res.status}，通常需要配置 Token）`, res.status);
    }
    const items = (res.json()?.items ?? []).map((it) => ({
      repo: it.repository?.full_name,
      path: it.path,
      htmlUrl: it.html_url,
      fragments: Array.isArray(it.text_matches)
        ? it.text_matches
            .map((m) => String(m?.fragment ?? "").trim())
            .filter(Boolean)
            .slice(0, 3)
            .map((f) => f.slice(0, 300))
        : [],
    }));
    if (!items.length) {
      const note =
        "GitHub 代码搜索未命中（GitHub 索引仅覆盖默认分支且部分仓库/新改动可能未建索引，不可据此断定符号或配置项不存在；请直接读取目标文件或使用本地工作区检索源码）。";
      return { text: note, sources: [], data: { items: [], indexLimitation: note } };
    }
    return {
      text: items
        .map((it) =>
          it.fragments.length
            ? `- ${it.repo}: ${it.path}\n  ${it.fragments[0]}`
            : `- ${it.repo}: ${it.path}`,
        )
        .join("\n"),
      sources: items.map((it) => ({ url: it.htmlUrl, title: `${it.repo}/${it.path}` })),
      data: items,
    };
  }

  if (toolName === "github_list_issues") {
    const p = new URLSearchParams({
      state: args.state ?? "open",
      sort: args.sort ?? "updated",
      per_page: String(Math.min(100, (args.limit ?? 20) * 2)),
    });
    if (args.labels) p.set("labels", args.labels);
    const res = await ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}/issues?${p}`, host, signal);
    if (!res.ok) return ghError(`获取 Issues 失败（HTTP ${res.status}）`, res.status);
    const items = (res.json() ?? []).filter((it) => !it.pull_request).slice(0, args.limit ?? 20).map((it) => ({
      number: it.number,
      title: it.title,
      state: it.state,
      htmlUrl: it.html_url,
    }));
    return {
      text: items.map((it) => `#${it.number} [${it.state}] ${it.title}`).join("\n"),
      sources: items.map((it) => ({ url: it.htmlUrl, title: `#${it.number} ${it.title}` })),
      data: items,
    };
  }

  if (toolName === "github_get_issue") {
    const base = `/repos/${enc(args.owner)}/${enc(args.repo)}/issues/${args.issueNumber}`;
    const [res, commentsRes] = await Promise.all([
      ghGet(base, host, signal),
      args.includeComments !== false ? ghGet(`${base}/comments?per_page=20`, host, signal) : Promise.resolve(null),
    ]);
    if (!res.ok) return ghError(`获取 Issue 失败（HTTP ${res.status}）`, res.status);
    const it = res.json();
    const comments = commentsRes?.ok ? (commentsRes.json() ?? []).map((c) => ({ author: c.user?.login, body: String(c.body ?? "").slice(0, 800) })) : [];
    return {
      text: `#${it.number} ${it.title}\n${String(it.body ?? "").slice(0, 3000)}`,
      sources: [{ url: it.html_url, title: `#${it.number} ${it.title}` }],
      data: { number: it.number, title: it.title, state: it.state, body: it.body, comments },
    };
  }

  if (toolName === "github_list_pull_requests") {
    const p = new URLSearchParams({
      state: args.state ?? "open",
      sort: args.sort ?? "updated",
      per_page: String(args.limit ?? 20),
    });
    if (args.base) p.set("base", args.base);
    const res = await ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}/pulls?${p}`, host, signal);
    if (!res.ok) return ghError(`获取 PR 列表失败（HTTP ${res.status}）`, res.status);
    const items = (res.json() ?? []).map((pr) => ({
      number: pr.number,
      title: pr.title,
      state: pr.state,
      draft: Boolean(pr.draft),
      head: pr.head?.ref,
      base: pr.base?.ref,
      htmlUrl: pr.html_url,
    }));
    return {
      text: items.map((pr) => `#${pr.number} [${pr.state}] ${pr.title} (${pr.head} -> ${pr.base})`).join("\n"),
      sources: items.map((pr) => ({ url: pr.htmlUrl, title: `#${pr.number} ${pr.title}` })),
      data: items,
    };
  }

  if (toolName === "github_get_pull_request") {
    const base = `/repos/${enc(args.owner)}/${enc(args.repo)}/pulls/${args.pullNumber}`;
    const [prRes, filesRes] = await Promise.all([
      ghGet(base, host, signal),
      args.includeFiles !== false ? ghGet(`${base}/files?per_page=30`, host, signal) : Promise.resolve(null),
    ]);
    if (!prRes.ok) return ghError(`获取 PR 失败（HTTP ${prRes.status}）`, prRes.status);
    const pr = prRes.json();
    const files = filesRes?.ok
      ? (filesRes.json() ?? []).map((f) => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          ...(args.includePatch !== false && f.patch ? { patch: String(f.patch).slice(0, 1200) } : {}),
        }))
      : [];
    return {
      text: `PR #${pr.number} ${pr.title} (${pr.head?.ref} -> ${pr.base?.ref})\n${String(pr.body ?? "").slice(0, 2500)}`,
      sources: [{ url: pr.html_url, title: `PR #${pr.number} ${pr.title}` }],
      data: { number: pr.number, title: pr.title, state: pr.state, merged: Boolean(pr.merged), files },
    };
  }

  if (toolName === "github_list_workflows") {
    const res = await ghGet(`/repos/${enc(args.owner)}/${enc(args.repo)}/actions/workflows?per_page=${args.limit ?? 30}`, host, signal);
    if (!res.ok) return ghError(`获取工作流失败（HTTP ${res.status}）`, res.status);
    const items = (res.json()?.workflows ?? []).map((wf) => ({ id: wf.id, name: wf.name, path: wf.path, state: wf.state, htmlUrl: wf.html_url }));
    return { text: items.map((w) => `- ${w.name} (${w.path}) [${w.state}]`).join("\n"), sources: [], data: items };
  }

  if (toolName === "github_list_workflow_runs") {
    const p = new URLSearchParams({ per_page: String(args.limit ?? 15) });
    if (args.branch) p.set("branch", args.branch);
    if (args.status) p.set("status", args.status);
    const ep = args.workflowId
      ? `/repos/${enc(args.owner)}/${enc(args.repo)}/actions/workflows/${enc(args.workflowId)}/runs?${p}`
      : `/repos/${enc(args.owner)}/${enc(args.repo)}/actions/runs?${p}`;
    const res = await ghGet(ep, host, signal);
    if (!res.ok) return ghError(`获取运行记录失败（HTTP ${res.status}）`, res.status);
    const items = (res.json()?.workflow_runs ?? []).map((run) => ({
      id: run.id,
      name: run.name,
      status: run.status,
      conclusion: run.conclusion,
      branch: run.head_branch,
      sha: String(run.head_sha ?? "").slice(0, 7),
      htmlUrl: run.html_url,
    }));
    return {
      text: items.map((r) => `- ${r.name} [${r.conclusion ?? r.status}] ${r.branch} (${r.sha})`).join("\n"),
      sources: items.slice(0, 5).map((r) => ({ url: r.htmlUrl, title: `${r.name} #${r.id}` })),
      data: items,
    };
  }

  throw new Error(`Unsupported github tool: ${toolName}`);
}
