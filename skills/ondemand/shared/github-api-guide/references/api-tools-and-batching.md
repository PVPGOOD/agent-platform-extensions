# GitHub 快速探查与并发批处理模式

按需确认当前启用的 GitHub 工具签名；单次查单个项目优先调用 `github_repo_digest`，多仓或关联分析优先并发请求并在内存中过滤汇总。

## 常用只读探查工具（`github` 分组）

- 单仓全景（首选）：`github.repo_digest({ owner, repo, recentCommits, treeDepth })`
- 组织/用户多仓：`github.list_repos`、`github.repo_info`、`github.get_file_contents`、`github.list_branches`、`github.repo_commits`、`github.get_commit`、`github.list_releases`
- 搜索：`github.search_repos`、`github.search_code`

## 典型批处理范式（零哈希噪音）

```js
const { repos } = await github.list_repos({ owner: "org-name", limit: 20 });
const active = repos.slice(0, 5);
const digests = await Promise.all(
  active.map((r) =>
    github.repo_digest({ owner: "org-name", repo: r.name, recentCommits: 10, treeDepth: 1 }),
  ),
);
const summary = digests.map((d) => ({
  repo: d.repo,
  status: d.maintenance.status,
  commits30d: d.maintenance.commits30d,
  latest: d.maintenance.recentCommits[0]?.subject ?? "",
  release: d.latestRelease?.tag ?? null,
}));
print(JSON.stringify(summary, null, 2));
return summary;
```

只在最终返回中保留回答所需字段，过滤与聚合留在内存中完成；超大单次结果会自动按 JSONL 落盘，按需定点检索即可。
