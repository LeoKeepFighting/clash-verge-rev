# 启动/切换订阅自动延迟检测 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 启动与切换订阅后自动对当前订阅全部分组跑一次延迟测试，结果经全局 DelayManager 刷新首页卡与代理页。

**Architecture:** 一个新前端 hook 挂主窗口根组件：两个触发器（启动=core ready+当前订阅激活；切换=profiles 快照过渡到非 null），门控=现有 `enable_auto_delay_detection`；测试写入唯一所有者 DelayManager，不自建缓存、不碰 Rust。

**Tech Stack:** React + TypeScript + MUI 仓库现有设施（useVerge / useProfiles / subscribeProfileSwitch / delay.ts DelayManager / proxy-view 类型）

**Spec:** docs/superpowers/specs/2026-12-21-auto-delay-on-activate-design.md

## Global Constraints

- 不写组件单测：仓库无组件测试设施（无 testing-library/jsdom），仓库 AGENTS.md 禁止推测性测试；验证门 = typecheck / lint / i18n:check / vitest 全绿 + Task 2 真机清单（既有 ledger ruling 延续）
- commit/push 一律 `--no-verify`（hooks 是 cargo make，本机无 Rust 工具链）；commit 消息英文 + Conventional Commit + Co-Authored-By: Claude Code <noreply@anthropic.com>
- 工作在 fork `dev` 分支（既有 ruling：dev 即集成分支），不新建分支
- i18n：本功能无新 UI 文字，不产生 locale 改动；若跑 i18n:format 只保留必要新增
- 交付沿用 fork 流程：CI fork-build → gh-proxy 下载 → 验 SHA256 → 用户确认 → 覆盖安装 → 真机复验
- DelayManager 是延迟状态唯一所有者：hook 只调用它的现成测试路径，不复制缓存/快照逻辑

## Review Focus

- 快速连续切换订阅、或启动测试未结束时切换：不得并发 bursts 重复测同一批节点（触发器去抖/去重）
- 当前订阅只有预设成员（DIRECT/REJECT 等）或分组为空：hook 静默 no-op，不抛错
- 会话中途关闭 `enable_auto_delay_detection`：后续触发器不再测试
- core 重启（内核升级/配置重载）后是否重测：按"每次激活只测一次"裁决，见 Task 1 Ruling
- 几百节点的大订阅：整组并发交给 DelayManager，hook 不得串行 await 全部成员导致触发器悬挂

---

### Task 1: 自动延迟检测 hook

**Files:**
- Create: `src/hooks/use-auto-delay-on-activate.ts`
- Modify: 主窗口根组件（实施时定位：渲染路由/布局的最外层组件，保证任何页面都挂载）

**Interfaces:**
- Consumes: `useVerge()` 的 `enable_auto_delay_detection`；`useProfiles()` 的 current uid；`subscribeProfileSwitch`/`getProfileSwitch`（`@/services/profiles`）；`delayManager` default export（`@/services/delay`）的现成单成员测试方法（实施时读 delay.ts 与 use-proxy-delay-state.ts 确定方法名与参数）；`@/types/proxy-view` 的 `memberDetails`/`isInteractableMember`；`use-proxy-delay-state.ts` 的 PRESET 名单语义
- Produces: 无导出 API（挂载型 hook：`useAutoDelayOnActivate(): void`）；Task 2 只依赖其行为，不依赖签名

- [ ] **Step 1: 读现成原语定调用面**

读 `src/services/delay.ts` 全文与 `src/hooks/use-proxy-delay-state.ts`：确定 DelayManager 暴露的单成员/分组测试入口（方法名、参数、是否返回 Promise、失败语义）、当前订阅分组与成员的枚举来源（proxy-view store 的 hook 名）、预设成员过滤写法。把确定的调用面写进 hook 实现；不新增依赖。

- [ ] **Step 2: 写 hook**

`src/hooks/use-auto-delay-on-activate.ts` 导出 `useAutoDelayOnActivate(): void`：
- 门控：`verge?.enable_auto_delay_detection === true`，false 时所有触发器 no-op
- 启动触发：core ready（现有 core 数据状态 hook 的 ready 信号）且当前 uid 非空，且本会话未测过（ref 去重）→ 执行一次
- 切换触发：`useSyncExternalStore(subscribeProfileSwitch, getProfileSwitch)` 快照过渡到非 null（首页卡同款门控模式），且 uid 与上次测试的不同 → 执行
- 执行：枚举当前订阅分组 → 过滤可交互成员与 PRESET 名单 → 逐成员调 DelayManager 测试路径，**fire-and-forget**（不串行 await 全量；错误吞掉静默）
- 每次触发只跑一轮：触发器触发瞬间记 ref，防重渲染/事件重入重复跑

- [ ] **Step 3: 挂载**

在主窗口根组件调用 `useAutoDelayOnActivate()`；确认挂载点在所有路由/页面之下（任何页面都触发）。

- [ ] **Step 4: 验证门**

Run: `bash -c 'pnpm typecheck && pnpm lint && pnpm i18n:check && pnpm test'`
Expected: 全绿（vitest 32/32，lint 0 warnings）

- [ ] **Step 5: Commit**

```bash
git add src/hooks/use-auto-delay-on-activate.ts <根组件路径>
git commit --no-verify -m "feat(home): auto-run delay detection on startup and profile switch

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

### Task 2: 交付与真机验证

**Files:**
- 无代码改动；交付循环 + verge.yaml 开关打开

- [ ] **Step 1: CI 构建**

push dev → `gh workflow run fork-build.yml --repo LeoKeepFighting/clash-verge-rev --ref dev` → 轮询至 completed success

- [ ] **Step 2: 验产物**

release assets 含 `*-setup.exe` + `.sig`；`updater` tag 双清单 name=干净 semver、sigLen>0；gh-proxy 下载安装包，Get-FileHash 与 release body SHA256 一致

- [ ] **Step 3: 覆盖安装（用户确认后）**

AskUserQuestion 确认 → 退应用 → `/S` 静默安装 → **应用退出窗口里把 verge.yaml `enable_auto_delay_detection` 写为 true** → 重启

- [ ] **Step 4: 真机清单（用户复验）**

1. 重启软件 → 代理页各分组与首页当前节点卡自动出现延迟数，无需手点
2. 切换订阅 → 新订阅分组延迟数在切换完成后出现，旧数据不串
3. 关掉开关 → 启动/切换不再自动测试
4. 节点全死时启动 → 静默超时，不弹窗、不卡 UI

- [ ] **Step 5: 收尾**

ledger 汇总 → 删 workspace → finishing-a-development-branch → 最终消息（Rulings/deferred minors/记忆建议）