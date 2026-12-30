---
name: official-lookup
kind: ondemand
agents: [chat.main, worker.fast, worker.heavy]
resumeHint: 优先直查官方 JSON / 注册表接口与文档入口，核对版本、渠道与发布日期，够用即停。
title: 文档、版本与官方注册表直查
description: 需要核对开源包/运行时版本、LTS 周期、API 参数、官方文档或公开服务现状时触发
---

查询包版本、语言运行时 LTS/EOL 或开源发布号时，**不要先扒官网 HTML 页面**——优先走官方结构化接口：
- 常见运行时（Node.js / Python / Go / Rust / Bun / Deno）与 npm / PyPI / crates.io / JSR，直接用专用包与运行时查询工具一次拿到准确结果。
- 涉及 Maven Central、NuGet、Go Module Proxy、RubyGems、Packagist、Homebrew、Docker Hub、endoflife.date 或 GitHub Releases 等官方 JSON/XML 端点时，读取 `references/registry-endpoints.md` 按标准 URL 模板并发直取，省去搜索和 HTML 解析。

指定网址直接读取。否则按产品定位官方 Docs / 变更日志 / 实时状态页，三者分别支持不同结论：版本核对渠道、支持周期和发布日期；价格注明地区、单位和生效条件；无事故历史不能证明当前在线。

API、SDK、配置和接入问题优先读对应版本的官方 Docs：
- 已知官网文档根地址时，优先通过 `/llms.txt` 发现结构化文档或直接抓具体子页；若只有首页或栏目入口，给网页读取传短关键词（`docsQuery`）先找最相关的同源子页，再并发读正文。
- 已知教程、配置清单与示例文件时可同轮并发读取；区分文档承诺、模板示例与源码实际行为，版本不同要标明。
- 导航不足或仍有缺口时再补文档限定搜索，常驻文档不加新闻时间窗；拿到支撑结论的一手事实即停。
- 多产品或多包对比时统一版本口径、发布日期与计量单位。
