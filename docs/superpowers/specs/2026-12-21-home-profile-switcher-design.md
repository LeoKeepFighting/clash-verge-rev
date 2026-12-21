# 首页订阅卡：列出全部订阅并卡内切换 — 设计

日期：2026-12-21　状态：已批准（用户选定交付方式 A，卡片形态按对话中 sketch 定稿）

## 意图与为什么

首页「订阅」卡（`src/components/home/home-profile-card.tsx`）只接收当前激活的
一个订阅，切换必须去侧边栏「订阅」页。用户希望像首页「当前节点」卡
（`current-proxy-card.tsx`，下拉选择形态）那样：在卡片内看到全部订阅并直接切换。

## 目标

- 卡头显示当前订阅名 + 下拉箭头；点击展开**全部订阅**列表，当前项打勾标记
- 点列表项立即切换激活订阅：复用 `services/profiles.ts` 的 `selectProfile(uid, force, current)`
  链路（排队、全局加载遮罩、与订阅页「使用」操作体验一致）
- 卡体保持现状：来源、到期、流量进度、更新按钮均显示当前激活订阅的信息

## 非目标

- 下拉列表内不做单项更新/编辑/删除等操作
- 不改订阅页、不改 Rust 后端、不改 IPC 契约
- 不向上游提 PR（个人 fork 自用改动；上游规则要求 feature 须有预存 issue）
- 不加 changelog 条目（fork 自用，非上游贡献）

## 方案（已定）

- **UI 形态**：下拉选择（蓝框节点卡同款，MUI Popper + MenuList 模式复用）
  vs 卡内平铺全部订阅列表。选下拉：不撑高卡片、与用户参照物一致。
- **交付**：A. fork 上加打包 workflow，GitHub Actions 出 Windows 安装包，
  从 fork Release 下载覆盖安装。vs B. 本地构建（需装 Rust/Node 工具链，
  每次编译 20-60 分钟）。选 A，与 MusicFree fork 同一路子。

## 约束

- Tauri 2 + React + MUI；改动集中在前端一个组件 + locales
- 订阅列表取 `useProfiles()` 的 `profiles.items`；切换后靠 `selectProfile`
  内部的 `setCacheData` 刷新查询缓存，卡片自然重渲染
- 文案进 `src/locales/`：en / zh / zhtw 同步新增，其余 12 语验证 fallback 行为，
  无 fallback 则补全
- Conventional Commits、英文；最小 diff，匹配 `current-proxy-card.tsx` 局部风格

## 实现要点

1. `home-profile-card.tsx`：卡头加 Popper 下拉（参照 `current-proxy-card.tsx`
   的 Popper/MenuList/ClickAwayListener 模式）；选项点击调 `selectProfile`，
   成功后 `onProfileUpdated?.()` + `refreshAll()`
2. locales 新增键（沿用 `home.page.cards.*` 命名惯例）
3. 新增 `.github/workflows/fork-release.yml`：workflow_dispatch 触发，复用/改造
   上游 Windows 打包流程出 NSIS 安装包，上传 fork Release
4. 验证：前端 type-check / lint；安装包 identifier 与官方一致（tauri.conf 不改
   identifier 即天然覆盖升级），打包后实机验证

## 留给实现者

- 确认 i18n fallback 配置（决定 locales 补几个）
- 上游 `autobuild.yml` / `prepare-release.yml` 中选更贴近 Windows 安装包的一条改造
- 用户本机未装 Rust：本地验证止于前端 lint/tsc，行为验证靠 CI 包实机安装