---
name: github-api-guide
kind: ondemand
resumeHint: GitHub API 只查近期、建仓和协作记录，筛选窗口非全历史。
agents: [worker.fast, worker.heavy]
title: GitHub 快速探查与公开 API 基础指南
description: 仅公开 API 的批量查询、组织汇总与协作记录疑难，项目评价走工作区
---

# GitHub 快速探查与公开 API 基础指南

## 1. 职责分流（先轻量探查，明显有兴趣立刻切本地 `.git`）
- **轻检索走 GitHub 公开 API（`github_*`）**：快速了解单个项目简介/star/近期维护/目录树（首选 `github_repo_digest` 一击拿全）、组织多仓清单、近期 commit 节奏与统计、Release 或单个文件读取。组织多仓汇总直接用 API，不逐个克隆。
- **深探究走本地 `.git` 工作区（`sandbox_git_prepare` + `sandbox_*`）**：一旦用户表现出明显兴趣——包括**项目架构/工程/agentic 评价、多份文档与核心源码核实、模块拓扑与调用链、AST 符号定位、`git diff`/全历史核对、对同一仓库的连续追问或改代码**——直接转用本地 `.git` 工作区（详见 `github-workspace-research`），无需再靠 `github_get_file_contents` 逐文件拉取。

建仓时间只看 github_repo_info.createdAt。提交查询的 selection 表明时段和完整性，筛选窗口的首条、条数不能当首提交或全量。历史核对走工作区 profile。

## 2. GitHub API 调用与省 Token 铁律
- 查 GitHub 数据一律调用懒加载分组 `github` 下的 `github_*` 工具，**严禁用 `web_fetch` 抓取 `github.com` 网页**。
- **只问简介或近期动态首选 `github_repo_digest`**：一次并发拿回元信息、语言占比、近 7/30 天维护活跃度、最新 Release、README 标题大纲、关键入口文件和 ASCII 目录树，零 40 位哈希噪音，省去 4–5 轮工具往返。
- 已有精确仓库 URL 或 `owner/repo` 时跳过仓库发现；已有短 SHA 时直接查该提交；近期更新优先用限定时间的 commit 列表。
- **渐进式按需子参考（用不到就不读）**：
  - 多仓并发批处理与内存过滤：`github-api-guide/api-tools-and-batching.md`
  - **仅当用户明确询问 Issue / PR / CI Actions 时才读**：`github-api-guide/issues-prs-actions.md`
