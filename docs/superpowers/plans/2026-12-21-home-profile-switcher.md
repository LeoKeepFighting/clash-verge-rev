# 首页订阅卡切换器 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 首页「订阅」卡内列出全部订阅并支持卡内下拉切换，交付方式为 fork 的 GitHub Actions 出 Windows 安装包。

**Architecture:** 纯前端改动：`home-profile-card.tsx` 卡头加 MUI Popper 下拉（复用 `current-proxy-card.tsx` 的模式），切换走现有 `selectProfile()` 链路；不改 Rust 后端与 IPC。fork 上新增一条 dispatch 式打包 workflow 出 NSIS 安装包。

**Tech Stack:** Tauri 2 + React + TypeScript + MUI + vitest（仅现有测试）；CI: GitHub Actions windows-latest。

**Spec:** `docs/superpowers/specs/2026-12-21-home-profile-switcher-design.md`

## Global Constraints

- 分支：`dev`（上游与 fork 的默认分支都是 dev，不是 master）
- 提交：英文 Conventional Commits（`feat(home): …`）；最小 diff，匹配 `current-proxy-card.tsx` 局部风格
- 不向上游提 PR、不改 Rust 后端、不改 IPC 契约、不加 changelog 条目（fork 自用）
- 文案进 `src/locales/`：en / zh / zhtw 三语同步新增；其余 12 语以 `pnpm i18n:check` / `pnpm i18n:format --align --apply` 的结论为准
- 交付门槛：`pnpm typecheck`、`pnpm lint` 0 error；`src-tauri/tauri.conf.json` 的 `identifier`（`io.github.clash-verge-rev.clash-verge-rev`）与 `productName`（`Clash Verge`）不改，保证覆盖升级
- 不新增单元测试（仓库无组件测试设施，repo AGENTS 要求"仅在任务要求时加最小测试"）；行为验证靠 CI 包实机安装（Task 3）

## Review Focus

- **一个订阅都没有**：卡体走 `EmptyProfile` 分支；切换器只在 `current` 存在时渲染，空态不出现下拉、不报错 → Task 1 Step 4 的代码检查 + Task 3 清单
- **只有一个订阅**：下拉只有一项；点当前项应无操作（`selectProfile` 在 `force=false` 且同 uid 时直接 return）→ Task 3 清单（用户当前可能只有一个订阅，需临时造第二个本地订阅验证切换）
- **切换时核心忙/更新中**：复用 `selectProfile` 的排队与 busy 提示，行为与订阅页一致，不新增错误路径 → Task 3 清单（连续点两项）
- **订阅名超长**：菜单宽度跟随锚点宽度、条目 ellipsis（照抄 current-proxy-card 的 Popper 宽度模式）→ Task 3 目视
- **其余 12 语缺新键**：`pnpm i18n:check` 报错与否由仓库工具裁定，缺则 `i18n:format --align --apply` 补齐 → Task 1 Step 3

---

### Task 1: 首页订阅卡切换下拉 + 三语文案

**Files:**
- Modify: `src/components/home/home-profile-card.tsx`
- Modify: `src/locales/en/home.json`、`src/locales/zh/home.json`、`src/locales/zhtw/home.json`

**Interfaces:**
- Consumes: `useProfiles()`（`src/hooks/use-profiles.ts`，返回 `{ profiles, current, … }`，`profiles.items: IProfileItem[] | undefined`、`profiles.current: string | undefined`）；`selectProfile(profile: string, force: boolean, current: string | null | undefined) => void`（`src/services/profiles.ts`）；`HomeProfileCardProps { current, onProfileUpdated? }`（已有）
- Produces: 无对外接口（纯 UI 组件内改动）

- [ ] **Step 1: 在 `home-profile-card.tsx` 加切换下拉**

  卡头 `cardTitle` 旁（或包装成一行）加一个 `ButtonBase` + `ArrowDropDown` 触发器，仅当 `current` 存在时渲染。点击展开 `Popper`（宽度=锚点宽度，照抄 `current-proxy-card.tsx` 的 `proxyMenuModifiers` 简化版）+ `MenuList` + `ClickAwayListener`：列出 `profiles.items`（过滤空项），当前 uid 项前加 `Check` 图标；点某项调 `selectProfile(uid, false, profiles?.current)`，随后 `onProfileUpdated?.()` 与 `refreshAll()`（已有），并关闭菜单。列表项文案=订阅名，超长 ellipsis。新键用于触发器 tooltip/aria-label：`t('home.page.cards.profile.switchProfile')`。

- [ ] **Step 2: 三语文案**

  `en/home.json` 的 `page.cards` 下加 `"profile": { "switchProfile": "Switch profile" }`；`zh/home.json` 同位置 `"切换订阅"`；`zhtw/home.json` `"切換訂閱"`。

- [ ] **Step 3: 校验**

  Run: `pnpm typecheck && pnpm lint && pnpm i18n:check`
  Expected: 0 error。若 `i18n:check` 报其余语言缺键：`pnpm i18n:format --align --apply` 后重跑至 0 error。
  前置：若本机无 pnpm，先 `corepack enable`（版本以 package.json 的 `packageManager` 字段为准）。

- [ ] **Step 4: 代码检查空态与单项路径**

  确认：`current` 为 null 时不渲染触发器与菜单（走 `EmptyProfile`）；`items.length <= 1` 时菜单仍可展开（不特判，`selectProfile` 自带同 uid no-op 守卫）。

- [ ] **Step 5: Commit**

```bash
git add src/components/home/home-profile-card.tsx src/locales/en/home.json src/locales/zh/home.json src/locales/zhtw/home.json
git commit -m "feat(home): add profile switcher dropdown to home profile card"
```

### Task 2: fork 打包 workflow + 推 fork + 出包

**Files:**
- Create: `.github/workflows/fork-build.yml`

**Interfaces:**
- Consumes: Task 1 的 dev 分支提交；`tauri.conf.json` 的 `version`（当前 2.6.1）；autobuild.yml windows job 的工具链步骤（Rust toolchain action、cache、`pnpm run prebuild <target>` + `pnpm build --target <target>`，windows target 串照抄 autobuild 的 windows matrix）
- Produces: fork Release 上的 `*-setup.exe` 安装包（Task 3 使用）

- [ ] **Step 1: 写 `.github/workflows/fork-build.yml`**

  `on: workflow_dispatch`；`permissions: contents: write`；job `build-windows` runs-on `windows-latest`：checkout → node 22 + pnpm → Rust stable + cargo cache（步骤照抄 autobuild.yml windows job）→ `pnpm install --frozen-lockfile` → `pnpm run prebuild <windows target>` + `pnpm build --target <windows target>` → 收集 `target/<windows target>/release/bundle/nsis/*-setup.exe` → 用 `gh` 建 Release：tag `fork-v<VERSION>-<shortsha>`（VERSION 取 `node -p "require('./src-tauri/tauri.conf.json').version"`），title `Clash Verge <VERSION> (fork)`，notes 写 commit sha，asset 为 setup.exe（有 `.nsis.zip` 一并传）。`env: GH_TOKEN: ${{ github.token }}`。

- [ ] **Step 2: 校验 workflow 语法并 commit**

  Run: `pnpm lint`（workflow 不在 lint 范围则跳过）；目视 YAML 缩进。
```bash
git add .github/workflows/fork-build.yml
git commit -m "ci: add fork dispatch build workflow for windows installer"
```

- [ ] **Step 3: 推 fork**

  Run: `git fetch origin dev && git merge-base --is-ancestor origin/dev HEAD && git push origin dev`
  Expected: fast-forward 成功（fork dev 是本地 HEAD 祖先）。若失败：停，报告分歧，不 force push。

- [ ] **Step 4: dispatch 构建并等完成**

  Run: `gh workflow run fork-build.yml --repo LeoKeepFighting/clash-verge-rev --ref dev`（必须带 `--repo`，gh 会优先解析 upstream 远端）；轮询 `gh run list` 至 completed。
  Expected: conclusion=success。

- [ ] **Step 5: 验证 Release 产物**

  Run: `gh release view <tag> --repo LeoKeepFighting/clash-verge-rev` 与 `gh release download <tag> --repo … --pattern "*-setup.exe" -D <临时目录>`
  Expected: asset 存在、文件 > 0 字节。

### Task 3: 实机覆盖安装与验证（用户参与）

**Files:** 无代码改动；产物为 Task 2 的安装包。

- [ ] **Step 1: 下载并校验安装包**

  下载 Task 2 的 setup.exe 到 `E:\Workstation\99-temp\`；记录 SHA256 与 Release 页一致。

- [ ] **Step 2: 用户确认后覆盖安装**

  询问用户 → 关闭运行中的 Clash Verge（含托盘）→ 运行 setup.exe（UAC 一次）→ 重开应用确认版本号与订阅数据仍在（覆盖升级不动用户配置）。

- [ ] **Step 3: 功能验证清单（用户操作或代操作）**

  1. 首页订阅卡出现下拉箭头；展开列出全部订阅，当前项带勾
  2. 若当前只有一个订阅：在订阅页临时导入一个本地 yaml 造第二个订阅，回首页切换 → 卡体信息变为新订阅，订阅页「使用」态同步
  3. 连续点两个不同订阅项：排队切换、无报错
  4. 超长订阅名条目不撑破菜单
  5. 空态：删除全部订阅后首页卡显示导入入口、无下拉（可选，验证后恢复）

- [ ] **Step 4: 清理**

  删除 `E:\Workstation\99-temp` 下安装包与临时目录；告知用户 fork 后续同步上游的方式（merge upstream/dev）。