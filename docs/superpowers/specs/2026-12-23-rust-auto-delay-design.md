# Rust 侧自动延迟检测设计（2026-12-23）

> 取代 `2026-12-21-auto-delay-on-activate-design.md` 的前端 hook 方案（该方案在轻量模式下失效）。
> 本文档记录与用户逐条确认的共识（grilling 会话 2026-12-23），实现计划见
> `docs/superpowers/plans/2026-12-23-rust-auto-delay.md`。

## 背景与根因（均已实证）

1. cli-desk 侧边栏面板只**被动读** mihomo 的 `history`（30s 重读），从不主动触发测延迟。
2. 前端 hook `use-auto-delay-on-activate.ts` 挂在主窗口 `_layout.tsx`；轻量模式
   （`--lightweight`）不创建主窗口（`init_window` 直接 skip），hook 永不运行 →
   用户不开 Verge 主窗口就没有任何全量测试，history 变旧，面板数据"死"。
3. 附带发现：`D:\Software\Clash Verge\clash-verge.exe` 磁盘文件曾被换成旧构建
   （运行镜像是新的，活体探测证实；重启会拉旧包）。本次覆盖安装一并修复。

## 目标

- 延迟测试机制迁入 **Rust 侧后台任务**：不依赖主窗口，Verge 进程活着就生效
  （cli-desk 不跑也保持新鲜）。
- 节奏：
  - 启动后（core ready + 有当前订阅）：**全轮**测试一轮，每订阅每会话只跑一轮；
  - 检测到**切订阅**：对新订阅跑一轮全轮；
  - 之后**周期性**每 `auto_delay_detection_interval_minutes` 分钟一轮全轮
    （null/0 → 默认 5，下限 1）。
- 门控：`enable_auto_delay_detection === true` 才跑；`direct` 模式跳过该轮；
  测试 URL 取 group 自带 `test_url`，否则 `default_latency_test`，否则
  `http://cp.cloudflare.com/generate_204`；超时取 `default_latency_timeout`，
  否则 10000ms。
- "全轮" = 所有可交互组（type ∈ Selector/URLTest/Fallback/LoadBalance），
  经 **`delay_group`**（`/group/{name}/delay`）逐组测试（方案 B，用户拍板）。

## 关键实证事实（2026-12-23 当场实验）

- 插件 API（`Handle::mihomo()`，tauri-plugin-mihomo@43648f00）：
  - `delay_group(&str, &str, u32) -> Result<HashMap<String, u32>>`
  - `delay_proxy_by_name(&str, &str, u32) -> Result<ProxyDelay{delay:u32}>`
  - `get_proxies() -> Result<Proxies{proxies: HashMap<String, Proxy>}>`
    （Proxy 含 `all/now/hidden/type/test_url/history`）
  - `get_base_config() -> Result<BaseConfig>`（含 `mode: ClashMode`）
- `/group/{name}/delay?url=&timeout=` 经命名管道实测 **200、426ms、每个成员
  history 均写入新记录**（基线 empty → 新时间戳/延迟值）→ 方案 B 前提成立，
  内核 history 即面板数据源。
- `/proxies/{group}/delay` 传组名会 504 超时——必须用 `/group/` 路由。
- 轻量模式下 `profile-changed` 事件**不会发出**（`handle_success` 仅在
  `get_main_window().is_some()` 时 notify）→ Rust 侧感知切订阅只能轮询
  `Config::profiles().data_arc().current` 的 uid 变化。
- 旧结论"mihomo 按需测延迟是 no-op"（cli-desk app.js:1478-1479 注释、hindsight
  条目）**已被推翻**，交付后更正。

## 删除与保留

- **删除**：`src/hooks/use-auto-delay-on-activate.ts` 及 `_layout.tsx` 挂载点
  （被 Rust 机制取代，避免双重测试与逻辑漂移）。
- **保留不动**：`current-proxy-card.tsx` 的单节点 5 分钟定时机制（仅窗口打开时
  运行，与 Rust 机制重叠无害）；设置页 UI 与 verge.yaml 字段原样复用。

## 验收标准（用户确认的 5 条）

1. 覆盖安装重启后，不手动打开 Verge 主窗口，cli-desk 面板延迟数据持续自动更新
   （观察 10 分钟以上，history 时间戳在走、排序随延迟变化）。
2. 启动 / 切订阅时全轮测试行为保留（history 时间戳可证）。
3. cli-desk 不运行时，Verge 进程内周期测试仍在跑（管道读 history 时间戳验证）。
4. 新包 `--lightweight` / ⟳ 更新按钮正常（了结 exe 悬案，装机后确认磁盘文件
   与运行镜像一致）。
5. 打包走既有流程：dev 提交 → CI `fork-build.yml`（workflow_dispatch）出包 →
   覆盖安装 `D:\Software\Clash Verge`。

## 约束与红线

- 本机无 MSVC；Rust 工具链为 rustup gnu（1.100.1），装在
  `E:\Workstation\01-apps\{rustup,cargo}`，本地只做 `cargo check`/`cargo test`，
  运行时验证靠 CI 出包后装机。
- 新装机前**不重启 Verge**（磁盘文件是旧构建）。
- git：dev 分支；commit 一律 `--no-verify`；英文 Conventional Commit +
  `Co-Authored-By: Claude Code <noreply@anthropic.com>`；签名密钥不提交不删；
  push / 触发 CI 前单独向用户确认。
- 不修改 verge.yaml 的既有字段语义；不新增配置项。

## 已知旁支（本次不改，仅记录）

- cli-desk `src/clash-api.js` 的管道正则只认 `verge-mihomo-sidecar-*`；
  service 模式下管道为 `verge-mihomo-production-*`，面板会报"管道未找到"。
  属 cli-desk 仓库的独立小修，是否纳入由用户另行决定。
- 磁盘 exe 被换成旧构建的操作者不明；装机后留意 `D:\Software\Clash Verge`
  是否再被改动。