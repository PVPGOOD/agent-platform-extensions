---
name: github-workspace-research
kind: ondemand
resumeHint: 优先本地 .git 工作区复用，用 topology/profile 定位后再用 AST 与分段直读核对源码、失败路径与测试。
agents: [chat.main, worker.fast, worker.heavy]
title: GitHub 仓库本地 .git 工作区深度调研
description: GitHub 项目评价/评分/对比、架构或源码机制深挖、演进历史核实或对同一仓库连续追问时的首选本地 .git 工作区指南（避免逐文件调远端 API）
---

# GitHub 与热点项目工作区调研

只要用户对某个 GitHub 仓库表现出明显兴趣（项目评价、架构/agentic 分析、核心源码核实、演进历史或连续追问），**优先拉到本地受控工作区（宿主机工作目录或容器 `/workspace`）用 `.git` 直接分析**——免消耗 GitHub REST API 额度、免被单文件截断、不强依赖 Docker，且后续追问可直接复用本地仓库秒级核查。
请根据当前问题所属场景，按需调用 `skills_read` 加载对应 `references` 手册：

## 场景路由表（按需选择读取）

| 场景 | 读取 Reference | 适用情况 |
|---|---|---|
| 项目定位与架构分析 | `github-workspace-research/repo-architecture.md` | 介绍项目定位、核心分层、模块依赖并绘制 ASCII 架构图 |
| 历史演进、Diff 与频率 | `github-workspace-research/git-history-and-diff.md` | 查最早提交、近期 `git diff`、精确提交时间、贡献者排行、文件热点 |
| 追问核实真实实现 | `github-workspace-research/code-verification.md` | 追问“某功能/机制在代码里有没有真实实现”时用 AST / 分段精读核实 |
| 组织级多仓库汇总 | `github-workspace-research/org-multi-repo.md` | 查某个 GitHub 组织下所有仓库的 commit 与 issue 活跃度 |

## 本地 `.git` 三拍工作流（单仓/多仓并行项目评价与源码深挖）
- **优先专用只读工具，勿绕路手敲 shell**：统一用 `sandbox_status`、`sandbox_git_prepare`、`sandbox_repo_topology`、`sandbox_git_insights`、`sandbox_grep`、`sandbox_code_inspect`、`sandbox_read_files`、`sandbox_read_file` 完成同步与取证，不要绕路用宿主/容器 shell 手拼 `git clone`/`ls`/`find` 浪费轮次或触发权限拦截；除第 1 拍可顺带 1 次 `github_repo_info` 拿 star/open_issues/release 元数据外，**严禁再逐文件调 `github_get_file_contents` 或匿名 `github_search_code`**。
- **第 1 拍（复用或浅克隆 + 元数据）**：先并发 `sandbox_status` / `sandbox_git_prepare(repo, cwd)`（省略 `branch` 走只读浅克隆，多仓并行时每仓使用独立相对目录名如仓库短名，互不冲突）+ 1 次 `github_repo_info`；若本地已有对应最新缓存直接复用。同步失败须明确写清覆盖范围，绝不用 README/文档自述冒充源码实测。
- **第 2 拍（全局骨架 + 全仓定位）**：本地就绪后同轮并发 `sandbox_repo_topology`、`sandbox_git_insights(action="profile")` 与 `sandbox_grep`（一次定位目标关键词/符号在全仓的全部 `file:line`），一拍拿全目录拓扑、CI/测试与核心源码坐标。
- **第 3 拍（单批并发精读源码）**：直接依据第 2 拍拿到的精确坐标，用 1 次 `sandbox_read_files`（单次批量读 1–10 个文件的目标行段）或并发 `sandbox_code_inspect`（AST 符号大纲）拉齐核心实现与代表性测试（区分“读过测试”与“实际跑过”），拿齐事实与缺口后立刻收口交付紧凑结构化证据包。
- **事实精度**：保留短 SHA、时间范围与浅历史标记；月度普通提交与合并分列，作者身份含机器人，不据此推算开发人数或工时；同一仓库后续追问直接复用本地缓存目录秒级补缺口。
