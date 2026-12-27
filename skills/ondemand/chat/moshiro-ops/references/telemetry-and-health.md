# Moshiro 遥测、母鸡超售/延迟与根因排查

未授相应 scope（`telemetry:read` / `telemetry:write`）时如实告知缺少权限。下列方法在运行时均挂载于 `moshiro` 命名空间（`moshiro_<方法名>` / `mcp.moshiro.<方法名>`）。

## 场景优先路由（少调工具、直达根因）

- **「为什么刚刚 CPU 到 100% / 突然卡顿 / 0-80 锯齿震荡？」**：优先调用 `agents_root_cause`（自动对齐秒级 CPU 构成 `user/sys/softirq/iowait/steal`、瞬时异常抓拍进程含脱敏 `cmdline/state/threads`、窗口内进程快照、Moshiro 自身探测/诊断任务重合与母鸡健康采样；若超过 raw 保留期会自动回放异常事件内嵌的 1s `raw_ticks`）。
- **「这几台 VPS 哪台母鸡最超售、哪台最干净？」**：调用 `agents_compare_health` 横向对比。
- **「这台机器是一直就这么慢，还是刚刚开始变差？」**：调用 `agents_node_baseline` 对比近期（默认 `1h`）与基线（默认 `7d`）。
- **「某一天的数据怎么样？」**：先查 `agents_days_list` 确认有数据的日期，再调用 `agents_day_report`（`day`: `YYYY-MM-DD`，可传 `tz_offset_min` 如 UTC+8 传 `480`）。
- **「此刻系统里谁在吃 CPU/内存/磁盘？」**：调用 `agents_host_snapshot`（可传 `run_bench: true` 顺便重测延迟微基准）。

## 只读查询与诊断工具（可直接执行）

- **时序遥测**：
  - `agents_telemetry_history`：支持秒级（`step_sec: 1/5/10/30`）与分钟/小时级（`60/300/3600`），支持 `day` + `tz_offset_min` 及 `format: "compact"`（含 `cpu_user_avg` / `cpu_sys_avg` / `cpu_softirq_avg` / `cpu_iowait_avg` / `cpu_steal_avg`）。超出原始秒级保留期时自动降级到分钟级并在返回的 `step_sec` 中注明实际步长。
- **进程与现场**：
  - `agents_host_snapshot`：实时抓取在线节点此刻的完整现场（遥测 + 超售/延迟 + Top-K 进程）。
  - `agents_process_snapshot`：实时抓取一次 Top-K 进程快照并落库。
  - `agents_process_history`：按时间窗或 `day` 查询历史 Top-K 进程（支持 `pid`、`proc_name`、`sort_by`: `cpu`/`mem`/`io`/`net`）。
- **母鸡超售与延迟**：
  - `agents_health_probe`：立即触发轻量微基准（CPU 调度唤醒抖动、8 MiB 随机内存延迟、64 KiB 4KB 读/写/fsync 延迟），返回最新超售评分/等级与依据并落库。
  - `agents_health_history`：查询历史超售评分、Steal、调度 P99、PSI、内存延迟与磁盘读写吞吐/IOPS/await/util/fsync 趋势（支持 `day` 与 `format: "compact"`）。
  - `agents_compare_health`：多节点横向对比并按超售风险降序排列。
  - `agents_node_baseline`：对比近期与历史基线漂移并给出 `稳定` / `轻微劣化` / `明显劣化` / `有所改善` 结论。
- **异常事件与日报告**：
  - `agents_anomalies_list`：按 `kind`（`cpu_high` / `cpu_sustained_high` / `cpu_oscillation` / `steal_high` / `iowait_high` / `mem_high` / `disk_slow`）、`range` 或 `day` 查询异常事件；默认不返回 `raw_ticks` 以省体积，需要 1s 回放时传 `include_ticks: true` 或直接调用 `agents_root_cause`。
  - `agents_root_cause`：一键根因关联（默认 `series` 为 `compact` 列式数组，需要对象数组时传 `format: "json"`）。
  - `agents_days_list`：列出已保留数据的 UTC 日期与各表记录数。
  - `agents_day_report`：按自然日汇总资源、超售分布、最卡顿 Top-10 分钟、当天最活跃进程 Top-15 与 24 小时逐小时明细。
- **采集策略查看**：`agents_collect_policy_get`（含 `cpu_freq_enabled`、`proc_sample_sec`、`proc_top_k`、`health_probe_sec`）。

## 写操作与策略变更（需先确认目标与影响）

- `agents_collect_policy_set`：调整节点采集策略（包括 `health_probe_sec`，`0` 为禁用，`30–3600` 秒）。
- `agents_telemetry_write` / `agents_telemetry_delete` / `agents_process_prune`：补录或清理历史数据（删除/清理优先用 `dry_run: true` 预览影响行数）。

## 汇报要点

- 区分「系统自身采集/测速负载」与「业务进程/宿主机争抢」：排查 CPU 尖峰时核对 `self_activity`、`cpu_steal_pct`、`cpu_iowait_pct` 与 `cpu_user_pct`。
- 明确注明时间窗、实际颗粒度（`step_sec`）与数据来源（如 `telemetry_raw` vs `anomaly_raw_ticks`）；若 Windows 节点未上报 `steal` / `PSI` / `await` / `cmdline`，如实说明平台限制而不臆测。
