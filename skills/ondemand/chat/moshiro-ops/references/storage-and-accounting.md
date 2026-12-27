# Moshiro 存储治理、缓存迁移与自身流量核算

未授相应 scope（`storage:read` / `storage:write` / `accounting:read` / `accounting:write`）时如实告知缺少权限。下列方法在运行时均挂载于 `moshiro` 命名空间（`moshiro_<方法名>` / `mcp.moshiro.<方法名>`）。

## 存储概览与策略

- **只读查询**：
  - `storage_overview`：查看各 SQLite 数据库物理体积、WAL/SHM、可回收空间、剩余磁盘与数据目录占比。
  - `storage_breakdown`：查看表级行数与字节占用明细。
  - `storage_policy_get`：读取当前保留期、压缩与告警策略（`raw_retention_min`、`metrics_retention_days`、`proc_retention_days` 等）。
  - `storage_files_list`：列出工作区文件（标注 `managed` / `legacy` / `unmanaged`）。
  - `asn_cache_list`：列出全部托管 IP/ASN 离线缓存源状态与更新时间。
  - `migrate_inspect`：只读预检遗留数据待迁移项与预计可回收空间。
- **变更与清理（高风险写操作，需确认目标并优先 `dry_run: true`）**：
  - `storage_policy_set`：修改保留期（如 `raw_retention_min` 15–1440 分钟）、压缩策略与磁盘告警阈值。
  - `storage_compact`：执行冷数据分块封存与增量/全量数据库压缩（`VACUUM`）。
  - `storage_prune`：按保留策略清理过期遥测、进程快照、探测明细与日志。
  - `storage_file_delete`：安全删除指定非活跃工作区文件。
  - `storage_legacy_clean`：清理已确认淘汰的遗留文件。
  - `asn_cache_refresh`：主动触发刷新指定或全部 IP/ASN 离线缓存源。
  - `migrate_run`：执行幂等遗留数据迁移（支持备份与瘦身选项）。

## Moshiro 自身流量核算与配额

- **只读查询**：
  - `traffic_footprint_summary`：汇总 Backend 与节点自身的控制面、探测数据面及 HTTP 出入流量。
  - `traffic_footprint_series`：查询自身流量的时间序列趋势。
  - `traffic_quota_get`：读取节点或服务的日/月流量配额与告警阈值。
- **变更操作（需确认）**：
  - `traffic_quota_set`：修改日/月流量配额、告警百分比与处置策略。
  - `traffic_footprint_reset`：重置指定节点或范围的自身流量累计统计。

## 汇报要点

- 涉及压缩、清理、删除或迁移时，先用只读检查（`storage_overview` / `migrate_inspect` / `dry_run`）列出预计影响范围与空间变化，再向管理员确认执行。
