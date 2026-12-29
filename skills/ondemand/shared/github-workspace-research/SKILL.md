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

## 本地 `.git` 两拍工作流（项目评价与源码深挖）
- **优先专用只读工具，勿绕路手敲 shell**：统一用 `sandbox_status`、`sandbox_git_prepare`、`sandbox_repo_topology`、`sandbox_git_insights`、`sandbox_code_inspect`、`sandbox_grep`、`sandbox_read_file` 完成同步与取证，不要绕路用宿主/容器 shell 手拼 `git clone`/`ls`/`find` 浪费轮次或触发权限拦截。
- **第 1 拍（复用或同步）**：先 `sandbox_status` 核对本地是否已缓存对应远端、分支与 HEAD；缓存能回答当前快照就直接复用，未缓存或需要最新提交时调 `sandbox_git_prepare(repo, cwd)` 省略 `branch`（只读同步模式）。同步失败须明确写清覆盖范围，绝不用 README/文档自述冒充源码实测。
- **第 2 拍（全局 + 源码直达）**：本地就绪后并发 `sandbox_repo_topology` 与 `sandbox_git_insights(action="profile")`，随后直接用 `sandbox_code_inspect`（AST 符号大纲）、`sandbox_grep`、`sandbox_read_file` 精读关键文档与核心源码文件及测试（区分“读过测试”与“实际跑过”）。
- **事实精度**：保留短 SHA、时间范围与浅历史标记；月度普通提交与合并分列，作者身份含机器人，不据此推算开发人数或工时；同一仓库后续追问直接复用本地缓存目录补缺口。
