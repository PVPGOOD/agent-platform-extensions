# 官方结构化注册表与版本发布接口速查（免 API Key）

查询依赖包版本、发布时间、维护活跃度或运行环境 LTS / EOL 周期时，直接向以下官方公开 JSON / XML 端点发只读请求（多包可并发批量拉取），避免抓官网 HTML 列表页或反复网页搜索。

## 1. JVM / Java（Maven Central）

- **按 Group + Artifact 查最新版本与时间戳（Solr JSON）**：
  `https://search.maven.org/solrsearch/select?q=g:<groupId>+AND+a:<artifactId>&rows=5&wt=json`
  示例：`https://search.maven.org/solrsearch/select?q=g:org.springframework.boot+AND+a:spring-boot-starter-parent&rows=5&wt=json`
  关键字段：`latestVersion`、`timestamp`（毫秒）、`versionCount`。
- **查全量版本清单（官方仓库元数据 XML，比 Solr 更新更及时）**：
  `https://repo1.maven.org/maven2/<group/path>/<artifactId>/maven-metadata.xml`
  示例：`https://repo1.maven.org/maven2/org/springframework/boot/spring-boot-starter-parent/maven-metadata.xml`
  关键字段：`<latest>`、`<release>`、`<lastUpdated>`、`<versions>`。
- **模糊搜包名**：
  `https://search.maven.org/solrsearch/select?q=<keyword>&rows=10&wt=json`

## 2. .NET / C#（NuGet v3）

- **查指定包全量版本列表（最快，包 ID 必须全小写）**：
  `https://api.nuget.org/v3-flatcontainer/<package_id_lower>/index.json`
  示例：`https://api.nuget.org/v3-flatcontainer/newtonsoft.json/index.json`
- **查包详情、下载量、最新版本与说明（SearchQuery JSON）**：
  `https://azuresearch-usnc.nuget.org/query?q=packageid:<package_id>&prerelease=false&take=5`
  示例：`https://azuresearch-usnc.nuget.org/query?q=packageid:Newtonsoft.Json&prerelease=false&take=5`
  关键字段：`version`、`totalDownloads`、`verified`、`projectUrl`、`versions`。
- **查单个版本发布日期与依赖（Registration Leaf / Index）**：
  `https://api.nuget.org/v3/registration5-gz-semver2/<package_id_lower>/index.json`

## 3. JavaScript / TypeScript（Node.js · npm · JSR）

- **Node.js 全量发布列表**：`https://nodejs.org/dist/index.json`（前几条即最新 Current 与各主版本最新补丁，含 `version` / `date` / `lts` / `npm` / `v8`）。
- **Node.js 官方 LTS 与 EOL 时间表**：`https://raw.githubusercontent.com/nodejs/Release/main/schedule.json`
- **npm 单包最新版**：`https://registry.npmjs.org/<package>/latest`（Scoped 包将 `/` 编码为 `%2F`，如 `@types%2Fnode`）。
- **npm 包精简全版本与 dist-tags**：`https://registry.npmjs.org/<package>`（加请求头 `Accept: application/vnd.npm.install-v1+json` 可大幅减小体积）。
- **npm 周下载量**：`https://api.npmjs.org/downloads/point/last-week/<package>`
- **JSR 包元数据**：`https://jsr.io/@<scope>/<name>/meta.json`

## 4. Python（PyPI）

- **单包完整元数据与最新版本**：`https://pypi.org/pypi/<package>/json`
  关键字段：`info.version`、`info.requires_python`、`info.license`、`info.project_urls`、`urls[].upload_time_iso_8601`。

## 5. Rust（crates.io）

- **Crate 元数据与近期下载量**：`https://crates.io/api/v1/crates/<crate>`
  关键字段：`crate.max_stable_version`、`crate.updated_at`、`crate.downloads`、`crate.recent_downloads`、`crate.repository`。

## 6. Go

- **Go 语言官方发行版列表**：`https://go.dev/dl/?mode=json`
- **Go Module 最新稳定版**：`https://proxy.golang.org/<module_path>/@latest`（大写字母需转义为 `!小写`，例如 `github.com/!azure/...`）。
- **Go Module 全部版本列表**：`https://proxy.golang.org/<module_path>/@v/list`

## 7. Ruby · PHP · Homebrew · Docker

- **RubyGems**：`https://rubygems.org/api/v1/gems/<gem>.json`
- **Packagist（PHP Composer）**：`https://repo.packagist.org/p2/<vendor>/<package>.json`
- **Homebrew Formula / Cask**：
  - `https://formulae.brew.sh/api/formula/<name>.json`
  - `https://formulae.brew.sh/api/cask/<name>.json`
- **Docker Hub 官方镜像 Tags**：
  `https://hub.docker.com/v2/repositories/library/<image>/tags?page_size=10&ordering=last_updated`

## 8. 生命周期 / LTS / EOL 与通用兜底

- **endoflife.date（跨生态统一 LTS / EOL 周期）**：
  `https://endoflife.date/api/<product>.json`
  常用 `<product>`：`nodejs`、`python`、`java`、`dotnet`、`spring-boot`、`go`、`postgresql`、`mysql`、`redis`、`ubuntu`、`debian`、`alpine`、`kubernetes`、`docker-engine`、`nginx`。
- **GitHub Releases（无专用注册表的开源项目）**：
  - 最新正式版：`https://api.github.com/repos/<owner>/<repo>/releases/latest`
  - 最近 N 个版本：`https://api.github.com/repos/<owner>/<repo>/releases?per_page=5`

## 使用要点

1. 一次问多个生态或包时，**同轮并发拉取**所有对应 JSON 端点，不要串行逐个搜网页。
2. 优先采信结构化接口里的**确切版本号 + 发布日期 + 渠道（LTS / Stable / EOL）**，与官网下载页或源码仓有冲突时以发布元数据为准并标明日期。
