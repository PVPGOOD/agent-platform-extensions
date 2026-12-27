# Moshiro 节点包管理、受控执行与 90 天变更审计时间线

未授相应 scope（`ops:read` / `ops:patch` / `shell:reboot` / `shell:exec`）或节点本地未开启对应开关时如实告知。下列方法在运行时均挂载于 `moshiro` 命名空间（`moshiro_<方法名>` / `mcp.moshiro.<方法名>`）。

## 推荐安全调用流程（更新 OpenSSH 等漏洞）

1. 调用 `ops_capabilities`：确认节点发行版、包管理器（`apt`/`apk`/`dnf`/`yum`/`zypper`/`pacman`/`opkg`）、运行模式（`direct` / `sudo_helper` / `socket_helper` / `unprivileged`）、关键包版本与 `allow_ops_patch` 状态。
2. 调用 `ops_pkg_check`：查看待升级安全补丁（支持 `security_only: true` 与逻辑别名如 `openssh`）。
3. 调用 `ops_pkg_upgrade`（先用默认 `dry_run: true` 预览影响），向 `owner` / `admin` 确认目标节点与包列表后，再传 `dry_run: false` 正式执行；涉及 `openssh` 时底层会在重载前自动执行 `sshd -t` 校验。
4. 调用 `ops_reboot_status`：若需重启，向 `owner` / `admin` 明确确认后再调用 `shell_reboot(confirm=true, delay_sec=5, reason=...)`。

## 只读查询与审计工具（可直接执行，`ops:read`）

- `ops_capabilities`：探测 OS/发行版/包管理器/提权模式/本地开关/关键包版本与重启状态。
- `ops_pkg_check`：只读检查可升级软件与安全更新（支持 `packages` 别名如 `openssh`）。
- `ops_reboot_status`：检查 `/var/run/reboot-required` 或 `needs-restarting -r` 状态。
- `ops_history`：查询 90 天内 `pkg_upgrade` / `shell_exec` / `shell_reboot` 执行记录（按节点/动作/时间过滤）。
- `auth_audit_series`：查询 90 天内 SSH 失败/成功与 sudo 提权分钟级聚合统计（含 Top 来源 IP 与脱敏用户名）。
- `drift_history`：查询 90 天内监听端口（`port`）、关键服务状态（`service`）与敏感配置 SHA-256 哈希（`file_hash`）变更 diff。
- `kernel_events_history`：查询 90 天内内核异常（`oom_kill` / `conntrack_full` / `io_error` / `fs_ro` / `segfault` / `link_state`）。
- `pkg_inventory_history`：查询 90 天内关键软件包（`openssh`/`openssl`/`kernel`/`glibc`/`sudo`/`curl`/`systemd`）版本快照，用于 CVE 暴露窗口回溯。
- `node_audit_timeline`：一键聚合 `ops` / `auth` / `drift` / `kernel` / `anomaly` 到同一条分钟级时间轴。

## 变更与高危操作（必须先向 `owner` 确认目标与影响）

- `ops_pkg_upgrade`（`ops:patch`）：默认 `dry_run: true`；Arch/`pacman` 禁止部分升级（需省略 `packages` 做完整同步）。
- `shell_reboot`（`shell:reboot`）：必须传 `confirm: true`，默认延迟 `5s`。
- `shell_exec`（`shell:exec`）：高危任意命令执行，需节点本地显式开启 `allow_shell_exec: true`；distroless 容器节点不支持直接执行。

## Rootless 限制说明

- 原生 `root` 节点自动使用 `direct` 模式，无需额外 helper。
- 非 root 原生节点或 rootless 容器节点若返回 `execution_mode: "unprivileged"`，如实提示需在宿主机一次性以 `root` 安装 `moshiro-ops-helper`（`sudoers` 或 Unix Socket 桥接）后再执行更新或重启。
