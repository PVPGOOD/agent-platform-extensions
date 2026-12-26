# Agent Platform Extensions

[Agent Platform](https://github.com/PVPGOOD/agent-platform) 的独立扩展仓库，维护按需 **Skills** 与 **MCP 清单 / 零依赖原生插件**。

## 内容

- **Skills（`skills/`）** — 38 个按需技能（`ondemand/`）与全部 `system/` 系统技能文本；主仓仅保留加载、分层与 KV 缓存引擎。
- **MCP（`mcp/`）** — 预设目录 `catalog.json`、35 个资讯源 `feeds-catalog.json`、6 份声明 `manifests/*.json` 与 5 个零依赖原生插件 `plugins/*`（`info-feeds`、`web-fetch`、`search`、`github`、`moshiro`）。
- **校验与打包（`scripts/` & `schemas/`）** — 零依赖 Node.js 24 脚本（本地全量校验+打包 `< 1s`），支持可选 Ed25519 签名。

## 开发规范

- **零外部依赖**：插件仅使用 Node.js 24 内置模块与宿主 `Host API`（`host.http.fetchPublic`、`host.text.stripHtml`、`host.vault.fetchWithSecret`），禁止引入 `npm` 包或符号链接。
- **密钥不落地**：不读取 `master.key` / 环境变量密钥；在 `manifest.secretSlots` 声明槽位与精确 `https://` 域名，由宿主代填认证头。
- **参数与边界**：工具入参用标准 JSON Schema 声明，由宿主统一校验；禁止符号链接与重名技能。
- **发版通道**：推送 `skills-vX.Y.Z` 或 `mcp-vX.Y.Z` 标签（均带 `--latest=false` 互不覆盖）；可选 Secret `EXTENSIONS_SIGNING_KEY`（Ed25519 PKCS#8 DER Base64）。

## 本地校验与联调

```powershell
node scripts/validate.mjs all
```

在主仓挂载本仓库目录跑回归：

```powershell
corepack pnpm test:regression --suite skills --skills-dir ..\agent-platform-extensions\skills
```

## 协议

[Apache License 2.0](./LICENSE)
