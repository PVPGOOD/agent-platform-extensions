# AGENTS.md — 扩展仓库编写规范

给在本仓库编写与维护 **Skills** 和 **MCP 插件** 的人类与 AI 的统一约束。

## 1. 倒金字塔分层原则（越往上越泛，下层统一收束）

按职责严格分层，**禁止把下层通用机制抄进上层业务 Skill**：

| 层级 | 目录 / 归属 | 负责什么 | 禁止放什么 |
| --- | --- | --- | --- |
| **底座运行时** | 主仓代码 + `ToolHub` / `LazyToolRuntime` / `ToolArtifactStore` | 鉴权、工具懒加载与发现、脚本执行、大结果落盘/检索、并发子 Agent 调度、Ed25519 验签 | 某个业务域或单个仓库的特判 |
| **安全与推理策略** | `skills/system/policies/<name>/SKILL.md` | **唯一安全与边界事实源**：硬安全底线、内部名保密黑名单、不可信数据隔离、权限边界、通用多跳检索与证据纪律 | 具体工具的长篇业务教程 |
| **表达与人设层** | `skills/system/persona/<name>/SKILL.md`、`skills/system/reply/<name>/SKILL.md` | **唯一人设与表达事实源**：统一第一人称、口语节奏、口癖密度、颜文字白名单/黑名单、反免责腔与分句风格 | 工具调用步骤 |
| **核心 Agent 层** | `skills/system/agents/<name>/SKILL.md` | 精简核心路由不变量（**硬上限 ≤ 3.5 KB**，防淹没人设与挤爆 `compact`：何时直调、何时派发、事件回流处置、何时复用证据） | 与 `policies/` 或 `persona/` 重复的安全/人设段落、具体业务 Skill 名、外部 MCP 插件工具名、易变的工具内部 JSON 路径 |
| **业务层（按需 L2）** | `skills/ondemand/<cat>/<name>/SKILL.md` | 纯领域知识、分析维度、方法选型、专业边界、汇报应包含的事实要素（**硬上限 ≤ 150 行且 ≤ 8 KB**） | **脱离或改写人设**、**重复粘贴通用安全/防泄露/不可信数据/免责提醒**、通用调度指令（`tool_discover`/`tool_call`/`tool_exec`/`artifact_*`/`jsonPath`）、通用口语/口癖模板 |
| **业务参考（按需 L3）** | `skills/ondemand/<cat>/<name>/references/*.md` | 详细清单、表格模板、排障步骤、领域协议说明（平时 0 token） | 重复粘贴上层原则或通用安全/人设提醒 |

### 硬约束（编写与评审铁律）

1. **禁止脱离人设**：所有回复默认遵循 `skills/system/persona/` 与 `skills/system/reply/` 唯一人设；业务 Skill 只定义“专业内容与方法”，不得擅自切腔调、塞防御性免责声明或覆盖颜文字规则。
2. **统一边界、禁止多点重复提醒安全**：防泄露、不可信数据隔离、凭据保护、权限校验与事实诚实底线全部收束在 `skills/system/policies/`；严禁在各个 `ondemand/` 或 `agents/` Skill 里“这个提醒一句安全，那个再提醒一句不泄露工具名/凭据”。
3. **改人设、改风格或加边界必须先问用户**：任何涉及新增或修改 `skills/system/persona/*`、`skills/system/reply/*`、`skills/system/policies/*` 的改动，必须**先向用户说明改动点并获得明确同意**后再落盘。
4. **反 AI 味、反防御性、反单一模板过拟合**：
   - 禁止在 Skill 正文或示例中引导或写死 AI 味套话（如 `一句话：xxx`、`先说结论：`、`不是……而是……` 强行对偶、`值得注意的是`、`综上所述`、`不代表 / 不等于 / 仅供参考 / 先说明采集限制` 等防御性叠甲）。
   - 禁止把回复框死成单一固定模子（例如强制每轮都“1 句结论 + 3 张固定表 + 3 点总结 + 反问结尾”）；允许主代理按语境在 **1–5 种自然形态**间自由切换（如直给口语短答、高密度紧凑 Markdown 表格 + 抓核心差异、具体案例/代码切入、带前提分流决策、轻快点评），多维对比常用 Markdown 表格优化信息密度但不换词复述表格。
   - **内外缺口口径分离**：子代理/工具层的“未核实缺口”仅供主代理内部把关防编造，严禁诱导主代理把内部缺口清单整段搬成对用户的免责声明；仅当缺失会**实质反转结论**时自然带半句。

### 例外边界（允许留在上层 `ondemand/`）

- **经确认的领域安全/语气覆盖**：例如 `emotional-support` 在危机或急性崩溃场景禁止俏皮颜文字，或急症转介 120。
- **领域专属方法与流程事实**：例如“比较协议稳定性优先选 `probe_compare` 而非全量 `results_list`”、“容器镜像升级跳过 `update_download` 直接 `update_apply`”、“运维写操作前核实状态并向管理员复述目标”。
- **工具真实参数约束**：例如某个外部工具的严格枚举值（`"ipv4"` 不能简写成 `"v4"`）。

## 2. Skills 目录与 Frontmatter 硬契约（不兼容的不注册）

每个 Skill 必须是独立目录，宿主与校验器同步强制执行：

```text
skills/<system|ondemand>/<category>/<name>/
  SKILL.md        # 必填：YAML frontmatter + 路由/核心要点
  references/     # 可选：按需加载的参考 .md 文档（零常驻成本）
  scripts/        # 可选：声明元数据（skills 发行包仅打包 .md，宿主不会自动执行）
  assets/         # 可选：声明静态模板/素材资源
```

1. **禁止扁平 `.md` 文件**：所有 Skill 必须位于 `<name>/SKILL.md`。
2. **YAML frontmatter 必填**：
   - `name`：必填，且**必须与父目录名完全一致**。`ondemand` 仅允许 `kebab-case`（`^[a-z0-9][a-z0-9-]{0,63}$`）；`system` 兼容下划线（`^[a-z0-9][a-z0-9_-]{0,63}$`）。
   - `description`：必填，≤ 1024 字符，写清“做什么 + 什么时候触发”。**禁用已废弃的 `whenToUse` 别名**。
   - 常用扩展字段：`kind`（`ondemand` / `system`）、`category`、`title`、`agents`、`resumeHint`、`publicReferences`、`scenePages`。
3. **禁止死链**：`SKILL.md` 正文提到的 `references/<file>.md` 及 `scenePages` 必须在 `<name>/references/` 中真实存在。
4. **安全边界**：严禁在 Skills、Manifest、插件或示例里出现真实密钥、Token、私钥、个人邮箱、本机路径或项目私有标识；禁止符号链接。
5. **单一事实源**：不要在 Skill 里硬编码易变的工具返回内部 JSON 路径（如 `content`、`result.data.content`）；工具返回结构与读取方式由工具 Schema 和运行时的 `offloaded` 元数据负责。

## 3. MCP 插件规范

- 零外部 npm 依赖，仅使用 `node:*` 内置模块与宿主 `@agent-platform/tools/host` 提供的能力（`http`、`text`、`storage`、`browser`、`vault`）。
- 对外请求使用中性 `User-Agent`，禁止包含项目名或个人标识。
- 密钥一律通过 `secretSlots` 交由宿主 `CredentialVault` 加密托管并代填认证头，插件不接触明文密钥。
- 工具名保持唯一且与声明的 `requiredRole` / `risk` 匹配；只读查询限 `member`/`admin`，写/副作用操作严格收紧权限。

## 4. 硬性自动化门禁与发布（违规即报错，非警告）

以下约束已在 `scripts/validate.mjs` 中写死为 **exit code 1 硬性报错**（主仓 `corepack pnpm test` 亦同步校验，防止后续修改或对话 `/compact` 后静默膨胀破坏人设与上下文压缩）：

1. **`skills/system/agents/*/SKILL.md` 体积硬上限 ≤ 3.5 KB**（3,584 bytes），且禁止硬编码任意 `mcp/plugins/*` 外部工具名或 `ondemand/` 业务 Skill 名。
2. **`chat.main` 常驻 `skills/system/` 总体积硬上限 ≤ 20 KB**，防止基座指令淹没 `persona/` 并挤压上下文压缩空间。
3. **`skills/ondemand/**/SKILL.md` 硬上限 ≤ 150 行且 ≤ 8 KB**，长表与端点清单必须下沉至 0 常驻成本的 `references/*.md`。
4. **分层越界一律报错（零 warn 放行）**：`ondemand/` 禁止出现底层运行时工具原语（`tool_discover` / `tool_call` / `tool_exec` / `artifact_*` / `jsonPath`）或覆写通用人设/口癖/免责规则。

提交或打 tag 前必须通过：

```powershell
node scripts/validate.mjs all
```

- 按需独立打 tag 发布：
  - Skills：`skills-vX.Y.Z`（触发 `release-skills.yml`）
  - MCP：`mcp-vX.Y.Z`（触发 `release-mcp.yml`）
- 启用宿主强验签时，在仓库 Secrets 配置 Ed25519 私钥 `EXTENSIONS_SIGNING_KEY`（PKCS#8 DER Base64），并在宿主配置对应 SPKI DER Base64 公钥。
- 涉及破坏性契约变更（如调整目录规范或最低宿主版本），先发兼容的扩展包版本，再发布新版宿主。
