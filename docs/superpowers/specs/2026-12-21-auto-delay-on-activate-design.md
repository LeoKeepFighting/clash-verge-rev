# 启动/切换订阅自动延迟检测 设计文档

日期：2026-12-21
状态：待实现（用户批准设计后另起计划）

## 意图与为什么

用户希望打开 Clash Verge 或切换订阅后，代理页与首页当前节点卡**不用手点测试**就有延迟数。
现状：延迟测试只有手动触发（代理页按钮）和首页当前节点卡自带的周期检测
（`enable_auto_delay_detection` + `auto_delay_detection_interval_minutes`，仅卡片显示期间测卡上那一组）。
启动后和切换订阅后，所有分组延迟数停在旧值或 -1（未测）。

## 目标 / 非目标 / 反目标

- 目标：启动（core ready + 当前订阅激活）与切换订阅后，对**当前订阅的全部分组**自动跑一次延迟测试，结果进入全局 DelayManager，所有消费者（首页当前节点卡、代理页分组）自动刷新
- 目标：受现有开关 `enable_auto_delay_detection` 控制；交付时把用户 verge.yaml 里该开关打开
- 非目标：不测其他订阅的分组；不新增设置项、UI 文字、i18n key；不碰 Rust / 核心 API；不修改首页卡周期检测逻辑；不做测试进度 UI
- 反目标：不做"全局 loading 遮罩"式阻塞；不让测试失败弹窗打扰

## 约束

- 延迟引擎单一所有者：`src/services/delay.ts` 的 DelayManager（缓存 TTL 30min、并发控制、
  分组快照、监听器）。新触发器必须经它写结果，不得自建缓存或直连核心 API
- 门控模式与首页卡切换器一致：profiles 快照（`subscribeProfileSwitch`）过渡到非 null 才触发，避免重复/竞态
- 成员过滤复用 `@/types/proxy-view` 的可交互成员判定与 `use-proxy-delay-state.ts` 的
  PRESET_PROXY_NAMES（DIRECT/REJECT 等不测）
- 单节点超时用现成 `DEFAULT_DELAY_TIMEOUT`；失败静默（超时分类现成）
- 仓库门：typecheck / lint / i18n:check / vitest 全绿；无组件测试设施（既有 ruling），真机清单代偿
- 交付沿用 fork 流程：CI 出包 → gh-proxy 下载 → 验哈希 → 用户确认 → 覆盖安装 → 真机复验

## 考虑过的方案

1. **新前端 hook 挂启动/切换触发器，调现成 DelayManager 测试路径（选定）**
   改动集中一处前端文件；启动挂点复用 core 数据状态 + profiles 快照；切换挂点与首页卡同款门控
2. 后端/核心驱动（Rust 里定时或事件触发测试）——否决：mihomo 不主动测延迟，要动 Rust 与核心 API，
   爆炸半径大，且 DelayManager 缓存在前端，后端测了前端也看不到
3. 扩展现有首页卡周期检测覆盖启动/切换——否决：它只测卡上那一组、且依赖卡片显示，覆盖不了代理页全部分组

## 已定的实现决策（用户拍板）

- 测试范围：当前订阅在代理页可见的全部分组（用户选；全部订阅太慢、只测卡上那组覆盖不够）
- 开关控制：复用现有 `enable_auto_delay_detection`（用户选；交付时在 verge.yaml 打开），
  开关语义保持"自动延迟检测"单一所有者，不分裂
- 启动测试后首页当前节点卡应有结果：卡订阅 DelayManager，同一写入路径，自动刷新（已向用户确认）

## 留给实现者

- hook 文件名与挂载点（主窗口根组件，保证任何页面都触发）
- 启动触发判据：core ready + 当前订阅激活的现成信号组合（useCoreDataStatus / profiles 快照），
  每次激活只触发一次（防重渲染重复触发）
- 枚举当前订阅分组的现成数据源（proxy-view store / useAppRefreshers）与分组过滤
- 与 DelayManager 并发控制的衔接：整组并发交给 DelayManager，hook 不另加节流
- verge.yaml 开关打开的时机：覆盖安装后的 restart 窗口（应用退出时写）

## 验证清单（真机）

1. 重启软件 → 代理页各分组与首页当前节点卡自动出现延迟数，无需手点
2. 切换订阅 → 新订阅分组延迟数在切换完成后出现，旧订阅数据不串
3. 关掉 `enable_auto_delay_detection` → 启动/切换不再自动测试
4. 节点全死时启动 → 静默超时（-1/超时色），不弹窗、不卡 UI