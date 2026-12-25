# Rust 侧自动延迟检测 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把"启动/切订阅自动测延迟 + 周期测延迟"从失效的前端 hook 迁到 Rust 侧后台任务，使轻量模式（无主窗口）下 mihomo history 持续被刷新，cli-desk 面板数据保持新鲜。

**Architecture:** src-tauri 新增 app-local 模块 `auto_delay`：纯逻辑函数（可单测）+ 一个 tokio 后台循环（core 就绪探测 → 读门控/模式/当前订阅 → 触发全轮）。全轮 = 对所有可交互组逐一调插件 `delay_group`（`/group/{name}/delay`，实测写 history）。前端 hook 删除。

**Spec:** `docs/superpowers/specs/2026-12-23-rust-auto-delay-design.md`（含全部实证事实与验收标准）

## Global Constraints

- 工作目录：`E:\Workstation\01-apps\clash-verge-rev`，dev 分支；**新装机前不重启 Verge**
- 所有 cargo 命令必须带以下环境（本机 rust-toolchain.toml 钉 1.100.1 会解析成 msvc 而失败）：

```bash
export RUSTUP_HOME='E:\Workstation\01-apps\rustup' CARGO_HOME='E:\Workstation\01-apps\cargo'
export PATH="/e/Workstation/01-apps/cargo/bin:$PATH"
export RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu   # gnu 工具链，绕过 rust-toolchain.toml 的 msvc 解析
export PATH="/e/Workstation/01-apps/mingw64-ucrt/ucrt64/bin:/e/Workstation/01-apps/rustup/toolchains/stable-x86_64-pc-windows-gnu/lib/rustlib/x86_64-pc-windows-gnu/bin/self-contained:$PATH"  # 两段都必须：前者给 cc-rs 真 gcc，后者给 dlltool 找 as/ld
export https_proxy=http://127.0.0.1:7897 http_proxy=http://127.0.0.1:7897  # 依赖下载/git 走代理
```

- 工具链已修复三处（2026-12-23，全部部署在 E 盘）：
  ① rust-toolchain.toml 钉 `1.100.1` 会解析成 msvc（本机无 link.exe 必败），必须用 `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu` 覆盖；
  ② rust-mingw 组件不带汇编器 `as.exe`，dlltool 生成导入库时要 spawn 它——已从 MSYS2 binutils 2.47 提取 `as.exe` 放入 `…\bin\self-contained\`；
  ③ 含 C 代码的依赖 crate 走 cc-rs，需要真 gcc——完整 MinGW 工具链（MSYS2 ucrt64：gcc 16.2.0 + binutils 2.47 + gmp/isl/mpc/mpfr/zlib/zstd/winpthread/default-manifest）部署在 `E:\Workstation\01-apps\mingw64-ucrt\ucrt64`，编译链接运行已全链路实测通过。
  若将来重装/升级工具链，需重做 ②③。

- git：commit 一律 `--no-verify`；英文 Conventional Commit；结尾加 `Co-Authored-By: Claude Code <noreply@anthropic.com>`；签名密钥不动不提交；**push 与触发 CI 前单独向用户确认**
- 不新增 verge.yaml 字段、不改既有字段语义；不动 `current-proxy-card.tsx` 定时机制
- 仓库规则（AGENTS.md）：最小测试——只给纯逻辑配单测（本地输入、不依赖 app/Core/用户配置）；编排循环不做 mock 测试，运行时验证靠装机后验收
- 插件 API（`Handle::mihomo()`，`src-tauri/src/core/notify/handle.rs:39-41`）：
  - `delay_group(&self, group_name: &str, test_url: &str, timeout: u32) -> Result<HashMap<String, u32>>`
  - `get_proxies() -> Result<Proxies>`（`proxies: HashMap<String, Proxy>`；Proxy 字段 `all: Option<Vec<String>>`、`hidden: Option<bool>`、`type`（字符串，序列化为小写开头的类型名如 `"Selector"`）、`test_url: Option<String>`）
  - `get_base_config() -> Result<BaseConfig>`（`mode: ClashMode`，序列化值 `"rule"|"global"|"direct"`）
- 配置读取：`Config::verge().await.data_arc()`（`src-tauri/src/config/config.rs:63`）；订阅当前 uid：`Config::profiles().await.data_arc().current`（`Option<String>`）

## Review Focus

- 轻量模式无主窗口时任务必须照跑（本次的核心目的）→ 验收①③（装机后人工验证，本地无法测）
- core 未就绪/内核重启瞬间 `get_proxies()` 报错：只许 log + 下轮重试，绝不允许 panic 或杀死后台任务 → Task 2 代码走查项
- 门控关闭（`enable_auto_delay_detection != true`）时任务必须完全静默（零探测流量）→ Task 2 代码走查项
- `direct` 模式跳过该轮 → Task 1 纯函数单测 + Task 2 走查
- 每订阅每会话一轮：uid 用 HashSet 去重（A→B→A 不重跑 A）；周期轮不受此限 → Task 2 走查
- 运行中改 verge.yaml（开关/间隔）：每 tick 重新读 `data_arc()`，不缓存旧值 → Task 2 走查

---

### Task 1: `auto_delay` 纯逻辑模块

**Files:**
- Create: `src-tauri/src/auto_delay/mod.rs`
- Modify: `src-tauri/src/lib.rs`（mod 声明区，按现有字母序插入 `mod auto_delay;`）
- Test: 同文件 `#[cfg(test)] mod tests`

**Interfaces:**
- Consumes: 无（纯函数）
- Produces（Task 2 依赖，签名必须一致）:
  - `pub fn resolve_interval_minutes(raw: Option<u64>) -> u64`
  - `pub fn is_interactable_group(proxy_type: &str) -> bool`
  - `pub fn resolve_test_url(group_test_url: Option<&str>, default_test_url: Option<&str>) -> String`
  - `pub fn resolve_timeout_ms(raw: Option<i16>) -> u32`
  - `pub fn is_skippable_mode(mode: &str) -> bool`

- [ ] **Step 1: 写失败测试**（`src-tauri/src/auto_delay/mod.rs` 内 `#[cfg(test)]`）

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interval_defaults_and_floor() {
        assert_eq!(resolve_interval_minutes(None), 5);
        assert_eq!(resolve_interval_minutes(Some(0)), 5);
        assert_eq!(resolve_interval_minutes(Some(3)), 3);
        assert_eq!(resolve_interval_minutes(Some(60)), 60);
    }

    #[test]
    fn interactable_group_types() {
        assert!(is_interactable_group("Selector"));
        assert!(is_interactable_group("URLTest"));
        assert!(is_interactable_group("Fallback"));
        assert!(is_interactable_group("LoadBalance"));
        assert!(!is_interactable_group("Direct"));
        assert!(!is_interactable_group("Strict"));
        assert!(!is_interactable_group("Compatibility"));
    }

    #[test]
    fn test_url_resolution() {
        let d = Some("http://default.example/generate_204");
        assert_eq!(resolve_test_url(Some("http://g.example/x"), d), "http://g.example/x");
        assert_eq!(resolve_test_url(None, d), "http://default.example/generate_204");
        assert_eq!(resolve_test_url(Some("  "), d), "http://default.example/generate_204");
        // 两者皆无 → 内核约定默认
        assert_eq!(resolve_test_url(None, None), "http://cp.cloudflare.com/generate_204");
        assert_eq!(resolve_test_url(Some(""), None), "http://cp.cloudflare.com/generate_204");
    }

    #[test]
    fn timeout_resolution() {
        assert_eq!(resolve_timeout_ms(None), 10000);
        assert_eq!(resolve_timeout_ms(Some(0)), 10000);
        assert_eq!(resolve_timeout_ms(Some(-1)), 10000);
        assert_eq!(resolve_timeout_ms(Some(3000)), 3000);
    }

    #[test]
    fn direct_mode_skipped() {
        assert!(is_skippable_mode("direct"));
        assert!(!is_skippable_mode("rule"));
        assert!(!is_skippable_mode("global"));
    }
}
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd src-tauri && cargo test --lib auto_delay 2>&1 | tail -5`（带 Global Constraints 的环境）
Expected: 编译错误 `can't find crate`/函数未定义（模块尚未注册或函数不存在）

- [ ] **Step 3: 实现五个纯函数 + `mod.rs` 骨架**

```rust
//! Background delay-detection policy helpers (pure logic, no Tauri deps).

pub const DEFAULT_INTERVAL_MINUTES: u64 = 5;
pub const DEFAULT_TEST_URL: &str = "http://cp.cloudflare.com/generate_204";
pub const DEFAULT_TIMEOUT_MS: u32 = 10_000;

pub fn resolve_interval_minutes(raw: Option<u64>) -> u64 {
    match raw { Some(v) if v > 0 => v, _ => DEFAULT_INTERVAL_MINUTES }
}

pub fn is_interactable_group(proxy_type: &str) -> bool {
    matches!(proxy_type, "Selector" | "URLTest" | "Fallback" | "LoadBalance")
}

pub fn resolve_test_url(group_test_url: Option<&str>, default_test_url: Option<&str>) -> String {
    for cand in [group_test_url, default_test_url] {
        if let Some(u) = cand.map(str::trim).filter(|u| !u.is_empty()) {
            return u.to_string();
        }
    }
    DEFAULT_TEST_URL.to_string()
}

pub fn resolve_timeout_ms(raw: Option<i16>) -> u32 {
    raw.filter(|v| *v > 0).map_or(DEFAULT_TIMEOUT_MS, |v| v as u32)
}

pub fn is_skippable_mode(mode: &str) -> bool {
    mode == "direct"
}
```

注意：`Proxy.type` 的实际 Rust 字段名与取值以 `tauri_plugin_mihomo::models::Proxy` 为准（源码在 git 依赖里，`cargo doc` 或报错信息可确认；JSON 里 type 值为首字母大写的 `"Selector"` 等——若 Rust 字段是枚举，`is_interactable_group` 的入参改为对应字符串化方式，测试同步改）。`lib.rs` 加 `mod auto_delay;`。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd src-tauri && cargo test --lib auto_delay 2>&1 | tail -5`
Expected: `test result: ok. 5 passed`

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/auto_delay/mod.rs src-tauri/src/lib.rs
git commit --no-verify -m "feat(auto-delay): add pure policy helpers for background delay detection"
```

---

### Task 2: 后台任务编排 + 前端 hook 删除

**Files:**
- Create: `src-tauri/src/auto_delay/runner.rs`（mod.rs 里 `mod runner; pub use runner::spawn;` 之类自定，接口 below）
- Modify: `src-tauri/src/auto_delay/mod.rs`（注册 runner 子模块）
- Modify: `src-tauri/src/utils/resolve/mod.rs`（`resolve_setup` 的 `futures::join!` 区域 spawn，参照 `init_timer`/`init_silent_updater` 的写法，约 L85-92）
- Delete: `src/hooks/use-auto-delay-on-activate.ts`
- Modify: `src/pages/_layout.tsx`（删 L16 import 与 L127 挂载）
- Modify: `CHANGELOG`（按 `template/Changelog.md` 的分组惯例加一条）

**Interfaces:**
- Consumes: Task 1 的五个纯函数；`Handle::mihomo()`；`Config::verge()` / `Config::profiles()`
- Produces: `pub fn spawn(app: tauri::AppHandle)`（内部 `tokio::spawn`，无返回值；resolve_setup 里调用一次）

- [ ] **Step 1: 实现 runner**

`runner.rs` 单个 tokio 任务，伪代码（结构照此，日志用 `log::info/warn`）：

```text
loop {
    sleep(10s)                                          // tick
    verge  = Config::verge().await.data_arc()           // 每 tick 重读，不缓存
    if verge.enable_auto_delay_detection != Some(true) { continue }
    uid    = Config::profiles().await.data_arc().current.clone()
    let Some(uid) = uid else { continue }               // 无订阅不跑
    base   = match Handle::mihomo().get_base_config() { Ok(b) => b, Err(e) => { warn; continue } }  // core 未就绪自然跳过
    mode   = base.mode 序列化字符串
    if is_skippable_mode(&mode) { continue }
    if !run_finished.get() { continue }                 // 上一轮未结束不叠加（单飞）
    due    = uid != last_seen_uid                        // 切订阅（含首见）
    if !due && now < next_periodic { continue }
    // → 执行全轮（置 run_finished，完成后清）：
    //   proxies = Handle::mihomo().get_proxies()  // Err → warn + return（下 tick 重试）
    //   for (name, p) in proxies.proxies:
    //       跳过 p.hidden == Some(true) 或 !is_interactable_group(p.type)
    //       url = resolve_test_url(p.test_url.as_deref(), verge.default_latency_test.as_deref())
    //       Handle::mihomo().delay_group(&name, &url, timeout_ms)  // Err → warn + 继续下一组
    //       timeout_ms = resolve_timeout_ms(verge.default_latency_timeout)
    //   全轮结束：若 due → ran_uids.insert(uid)；若周期触发 → next_periodic = now + resolve_interval_minutes(verge.auto_delay_detection_interval_minutes)
    //   若为订阅首见轮 → ran_uids.insert(uid)
}
```

去重语义（对齐前端 hook）：`ran_uids: HashSet<String>`——**订阅触发的全轮**每 uid 每会话只跑一次；`last_seen_uid` 用于识别切换；**周期轮**每 interval 分钟无条件跑（不受 ran_uids 限制）。初始 `next_periodic = 首次全轮完成时间 + interval`。任何一步出错只 warn，循环永不退出、永不 panic。

- [ ] **Step 2: 在 `resolve_setup` spawn**

参照同文件 `init_silent_updater`（`src-tauri/src/utils/resolve/mod.rs:83` 附近，内部 tokio::spawn）的挂法调用 `auto_delay::spawn(handle)`。轻量模式下 resolve_setup 同样执行（lib.rs setup 路径），确认 spawn 点不在任何"仅窗口"分支内。

- [ ] **Step 3: 删除前端 hook**

删 `src/hooks/use-auto-delay-on-activate.ts`；`src/pages/_layout.tsx` 去掉 import（L16）与组件挂载（L127）。然后全仓 grep `use-auto-delay-on-activate|AutoDelayOnActivate|auto-delay` 确认无残留引用（`src-tauri` 新代码除外；specs/plans 文档保留）。

- [ ] **Step 4: 本地验证**

Run: `cd src-tauri && cargo check 2>&1 | tail -5 && cargo test --lib auto_delay 2>&1 | tail -3`（带环境）
Expected: check 无 error；测试仍 5 passed

- [ ] **Step 5: Commit**

```bash
git add -A   # 确认 git status 无签名密钥/无关文件后再 add 具体路径
git commit --no-verify -m "feat(auto-delay): run delay detection rounds from a Rust background task

Moves startup/profile-switch/full-group delay testing out of the
main-window-bound frontend hook into an app-lifetime background task,
so lightweight mode (no main window) keeps mihomo history fresh for
the cli-desk panel. Periodic rounds every auto_delay_detection_interval_minutes
(default 5). Frontend hook removed; card-level timer untouched."
```

---

### Task 3: 推送、CI 出包、装机与验收（每步外发前向用户确认）

**Files:** 无代码改动；本任务是流程。

- [ ] **Step 1: 用户确认后 push dev**（git 走代理；`--no-verify` 不影响 push——pre-push hook 被 `--no-verify` 跳过）
- [ ] **Step 2: 用户确认后触发 CI**：`gh workflow run fork-build.yml --ref dev`（或用户手动在 Actions 页触发）；等待 windows-latest 构建出 `*-setup.exe` + `.sig` 与 release `fork-v<version>-<sha7>`
- [ ] **Step 3: 覆盖安装**：先停 Verge（经 cli-desk 托盘"退出"级联停引擎，或用户手动）→ 运行新 setup.exe 装到 `D:\Software\Clash Verge` → 确认磁盘 exe 时间戳/大小已更新（了结"旧文件"悬案）
- [ ] **Step 4: 启动与验收**（对应 spec 验收 1-5）：
  - cli-desk 拉起 Verge（`--lightweight`），**不打开主窗口**
  - 验收①：等 ≥10 分钟，管道读任一节点 history 末条时间戳应每 ≤(interval+一轮耗时) 刷新；面板排序随延迟变化
  - 验收②：切订阅（`/commands/profile?uid=`）后该订阅全组 history 时间戳更新
  - 验收③：验证时 cli-desk 完全退出，仍能看到 history 被刷新（周期轮来自 Verge 进程）
  - 验收④：新 exe 字符串探测 `--lightweight` 命中；⟳ 更新按钮反馈成功
  - 验收⑤：release 产物、安装路径、版本号正确
- [ ] **Step 5: 交付后维护**（需用户确认再动记忆）：更正 cli-desk `src/renderer/app.js:1478-1479` 与 `app.js:1621-1622` 的 no-op 注释；更正 hindsight "mihomo 延迟 NO-OP" 条目；更新文件记忆 `auto-delay-on-activate`（机制已迁 Rust）；04-temp 实验目录按约定清理

---

## Self-Review 记录

- Spec 覆盖：根因修复（Task 2 spawn 于 resolve_setup，轻量模式生效）✓；节奏三触发（Task 2 伪代码 due/periodic/ran_uids）✓；门控与 direct（Task 1 单测 + Task 2 走查）✓；hook 删除（Task 2 Step 3）✓；卡片机制不动（未列入任何 task）✓；验收 5 条（Task 3 Step 4）✓；红线（Global Constraints）✓
- 类型一致性：Task 1 五个函数签名即 Task 2 消费面，已对齐
- 未决事实留给实现时核对：`Proxy.type` 的 Rust 侧字段名/类型（JSON 值已实证为 `"Selector"` 等首字母大写字符串）；`ClashMode` 的 Rust 字符串化方式——两者以编译错误/插件源码为准，Task 1 Step 3 已注明