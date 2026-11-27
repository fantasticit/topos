# Q1 实现 B：产品界面接线阻塞回执

状态：阻塞，未完成产品界面实现。没有提交、推送、改锁文件或新增依赖；已通过审阅的 gallery 原样保留，没有产品代码引用 gallery。

## 已核对

- 已登记 `boundary confirm`，读取 `sumi task/context`、第二阶段裁决与 Q1 spec/UX 索引；工作区开始时无未提交改动。
- 已查看第二轮消息主态、任务组织、持续目标的亮暗截图（`device/gal2/q1-{06,11,00}-{light,dark}.png`）。尚未查看其余第二轮截图，不宣称完成全场景视觉核对。
- 当前 RPC 注册位于 `packages/topos-host/src/q1-task-rpc.ts`；历史事务、组织、标签、收件箱、恢复、辅助路由、语言偏好已有真实入口。
- 产品组合根为 `AppWorkspace.tsx`，任务公共上下文为 `TaskRuntime.tsx` / `TaskWorkspaceServices.tsx`。设置应复用现有 `PreferencePageProvider`、`ModelSettingsProvider` 与设置注册，不另建导航。

## 阻塞与证据

1. **集成依赖尚未安装。** 执行 `pnpm --filter @topos/host exec vitest run test/history/history-wire.test.ts`，退出 1，0 条用例执行；收集阶段提示 `Failed to load url fflate`，导入点为 `packages/topos-plugin-runtime/src/portable-zip.ts`。该依赖属于 Q6 已批准的 ZIP 能力，须由指挥统一安装与处理锁文件。本轮没有尝试安装、改锁、模拟模块或修改守卫；没有反复运行同一阻塞。
2. **持续目标插件缺少界面依赖授权。** `packages/topos-plugin-goal/package.json` 当前只有 core 与 plugin-node-api 运行依赖，没有 React/antd、公开 UI/surface 客户端依赖；gallery 通过仅开发用的上下文注入组件，不能被产品引用。已核对现有插件 embedded surface 实现，需要正式声明界面依赖与构建入口。建议指挥批准本插件声明现有仓库版本的 `react`、`react-dom`、`antd`、`@topos/ui`、`@topos/plugin-ui-api` 及必要的 Vite 构建开发依赖，由指挥统一安装并处理锁；不引入新版本或第三方 UI 库。没有借用未声明的间接依赖，也没有将插件知识放入平台。

## 接线时还需解决的事实

- 历史提交后仅刷新任务目录不足以更新当前窗口持有的转录。宿主历史已变更，但客户端现有 `attach` 对同一监听器有重复订阅去重；不能直接再次 attach 并假装已刷新。应增加有版本校验的权威快照读取，并在客户端原子替换对应任务转录；需覆盖历史变更与后续输入交错、切任务后的迟到响应。
- 转录帧序号与会话日志序号不是同一语义，消息动作不能拿 UI 行序号直接充当 `MessageAnchor.seq`，也不能按文本猜重复消息身份。须建立明确的权威锚点接线，再开放编辑、删除、分叉与回退操作。
- 语言偏好已持久化不等于全应用已翻译。完整语言生效仍须字典迁移及 Q5 原生菜单接口核对；不得只保存英语选项后宣称整个产品已切换。

以上为核对结果，不是已实现的接口。本轮没有新增/修改公共接口。曾为历史快照准备一条回归用例，因上述依赖导致收集失败，已移除该尚无实现的试验用例，未保留半成品产品改动。

## 未完成场景与后续入口

Q1-01～13 全部未进入产品实现，不将 gallery 演示计入 Wire：

- Q1-01～03：对话消息悬浮菜单 → 编辑/删除/分叉/回退；任务标题 → 分支树。
- Q1-04：插件自身的输入器工具条 surface → 持续目标设置/暂停/继续/清除。
- Q1-05～06：对话旁导航轨、回答操作 → 图片导出；在线分享与语音缺能力时显示不可用。
- Q1-07～08：输入器任务控制下拉 → 通知/本轮能力/中断恢复。
- Q1-09：应用搜索 → 正文检索与命中跳转。
- Q1-10～11：侧栏收件箱切换、任务组织 → 延期/完成/取回、标签、视图与导航偏好。
- Q1-12～13：现有设置壳 → 辅助模型、通用中的显示语言。

## 验证与待复验

- 宿主定向测试：因缺少 `fflate` 收集失败，无用例结果，不宣称 Red/Green 或变异验证完成。
- 未改产品代码，因此未运行包级 typecheck/lint 或全仓测试。没有核心逻辑变动，无变异记录。
- 指挥处理依赖后，应重新开展实现与定向测试，再核对全部初稿与亮暗/≤900px 窄窗、焦点归还、减少动态、真实 PNG 剪贴板、模型用量与恢复结果。当前没有可验收的新增产品入口。
- 文档格式与 `git diff --check` 通过；`sumi run check` 为 `PASS check#r20261127073150911-1b4d85`（delta，仅 5 条受保护路径 info）。此结果只覆盖当前仅回执的改动，不表示产品界面实现或宿主测试通过。

## 解除阻塞后的实施回执（本轮）

本节覆盖上方旧阻塞状态。指挥已安装依赖，并批准声明仓库已有 UI 依赖；本轮已实现真实产品入口，保留 gallery，不提交、不推送、不改锁文件。完成范围为 Q1-01～13 的 15 个主要界面入口；能力缺席部分仍按真实未连接状态呈现，下面单列未完项，不把降级当成能力实现。

### 入口与接线

- 消息悬浮菜单：编辑、删除、分叉、回退接 `task.history.read/preview/commit/operation/resend/cancel/snapshot`。按完整可见投影核对宿主锚点，排除其他发言者运行；不使用帧序号充当日志身份。修改后按版本拉取权威转录，迟到快照不能覆盖后到帧；历史变更通知保留作用域与操作元数据。编辑停止回执不当终态，断连/取消结束等待；重发失败保留核对与放入草稿入口，同一事务不二次提交。
- 任务标题栏右侧：分支树读取真实父子链接、标题与访问状态；任务组织包含标签、视图、导航。标签接目录与关联 RPC、删除预览令牌及版本；视图真实作用于原任务列表，普通工作区菜单保留；贡献导航只按稳定身份保存顺序与显隐。
- 对话导航轨复用当前虚拟列表；应用搜索中的正文入口接 `history.search` 分页与真实覆盖范围，命中先导航任务再定位权威轮次。图片入口接 `task.history.export-content` 与真实历史读取，正文预览转 PNG，外图和附件不包含在 PNG 中。
- 侧栏收件箱读取 `task.attention.snapshot`，完成、延期、提前取回走实际 RPC 与活动版本。已归档项导航至现有归档设置，不作为当前活跃任务打开。未增加插件侧栏私有协议。
- 输入器任务控制接通知静音和中断恢复 RPC；未知接收结果保留核对，不自动重发。建议按钮接 `auxiliary.generate/cancel`，返回与应用建议时分别核对草稿票据；不自动发送。
- 设置沿用现有壳：辅助模型接路由读写、真实模型列表、连接检查与独立用量；通用语言接 `locale.preferences.get/set`、本切片英语资源和 `locale.error.describe`，与回答语言分开。
- 持续目标由插件自身登记 `composer-addon` embedded surface，使用公开 `workspace.current` / `conversation.current` / `appearance.tokens` 取上下文，接自己的 read/set/pause/resume/clear controls；默认只读执行，真实缺省模型不可用时保持失败，不伪造任务结果。

### 新增与扩展的公共接口

- `packages/topos-host/src/task-capabilities-api.ts` 导出 `taskHistorySnapshot(host, ref, expectedRevision)`；RPC `task.history.snapshot({ workspaceId, sessionId, expectedRevision })` 返回 `{ historyRevision, envelope: { type: 'frames', sessionId, frames, replay: true } }`，拒绝运行中与修订冲突。历史读取前后检查任务空闲，不重新 attach 冒充刷新。
- `task.branches.list` 的 items 增量返回真实 `title?`、`accessible`；不可访问项不泄露标题。`task.attention.snapshot` items 增量提供 `tagIds`、可获得时的 `activityAt`，不编造时间。
- `@topos/app` 公开入口导出 `RuntimeTaskControlPort` / `RuntimeTaskControl`。通过 `App` 的可选 `taskRuntimeControls` 注入：`list(ref): Promise<readonly RuntimeTaskControl[]>`；`set(ref, { id, enabled, expectedRevision }): Promise<void>`。项目包含身份、标题、enabled、available、revision 和可选 reason；Q1 是消费方，提供方尚未接入时明确未连接。接口源文件为 `src/features/conversation/model/task-runtime-controls.ts`。
- 持续目标插件新增 `goal-controls` surface 声明及 `mountPluginSurface(element, client)` 导出，入口为 `dist/surface-app/embedded.js`。React/React DOM、antd、plugin-ui-api、类型、Vite、RTL、jsdom 均为仓库已有版本；仅声明 package.json，未改锁。沙箱验证使用已有 node_modules 的本地解析链接，指挥统一安装后应复验正式链接与发行产物。

### 未完成与待复验

- 任务级运行能力控制等待提供方注入上述端口；本轮没有替别人实现控制机制。文件恢复、语音、语义检索、在线服务仍不可用；附件编辑重发不开放。目标设置采用插件弹出 surface、延期采用确认弹窗等偏离已写入 `specs/q1-tasks/ux/index.md`。
- 全应用英语字典迁移、其他插件与原生菜单语言同步未完成；本轮只接语言偏好、本切片资源及安全错误说明，缺词回退中文，不修改用户正文或名称。辅助建议尚未自动轮末生成。
- 编辑待重发状态在当前窗口上下文保留，后端有操作回执；关闭窗口后自动发现未交付草稿仍缺持久化 UI 发现入口，不声称跨重启完整自动恢复。
- 本轮未监听端口、未做产品浏览器截图或原生验证。指挥需复验亮暗、≤900px、Tab/Esc/焦点归还、减少动态/透明、运行中停止编辑/断连重连/重复点击、分叉预填、搜索虚拟列表定位、真实模型检查与取消、收件箱本机时区、目标弹出高度与 PNG 下载/剪贴板。无 Rust 改动。

### 验证记录

所有命令在当前 worktree 执行，仅验证受影响包与相关边界用例，未运行全仓测试。

- `pnpm --filter @topos/app typecheck`、`pnpm --filter @topos/app lint`：退出 0，含新组件与测试；不是仅 lint 已跟踪文件。
- `pnpm --filter @topos/app exec vitest run test/features/conversation/model/{history-actions,branch-tree,stop-for-history,task-error,task-view}.test.ts test/features/conversation/ui/tasks/task-management-wire.test.tsx test/app/composition/live-history-state.test.ts test/app/composition/settings-registration.test.tsx test/app/composition/settings-contribution-navigation.test.tsx test/features/preferences/ui/locale-settings.test.tsx`（实际命令逐个展开路径）：10 文件 23 用例通过。覆盖重复正文锚点、他人运行隔离、快照交错、停止终态/取消/断连、安全错误、分支树、任务视图；组件用例覆盖通知版本保存、分叉与历史更新、编辑提交一次且重发可独立重试，语言偏好独立保存。
- `pnpm --filter @topos/host exec vitest run test/history/history-wire.test.ts test/history/history-search.test.ts test/task-organization.test.ts test/task-recovery.test.ts test/auxiliary/auxiliary-calls.test.ts`：5 文件 16 用例通过。`pnpm --filter @topos/host typecheck`、`lint` 通过。测试已能收集，原 fflate 阻塞解除；类型检查前构建宿主现有上游依赖以更新声明。
- `pnpm --filter @topos/plugin-goal typecheck`、`lint`、`test`：3 文件 6 用例通过；包括真实 surface 注册、controller 与设置/暂停组件交互。`pnpm --filter @topos/plugin-goal build` 通过，生成声明、运行入口及 embedded bundle；antd 的构建提示未作为失败隐藏。
- `pnpm --filter @topos/app exec vite build --outDir /private/tmp/topos-q1-product-final-build`：产品入口离线构建退出 0；保留现有大 chunk 警告，没有为消警告改构建阈值。构建不等于浏览器或原生验收。
- 边界：`pnpm --filter @topos/plugin-acceptance exec vitest run test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts test/package/plugin-no-platform-path.test.ts test/package/plugin-no-platform-layout.test.ts test/package/distribution-catalog.test.ts`：5 文件 43 用例通过，未修改守卫。额外运行 `test/catalog/embedded-surface-entry.test.ts` 失败：发行清单内多项其他插件源码声明已更新而本地 dist 尚旧，注册入口/导出/铺包文件不匹配；失败清单没有本组插件。按范围约束不改他组代码、不全仓构建，待指挥汇聚构建发行目录后复验。
- TDD：历史快照先红（1 失败 / 5 通过），增加 RPC 后绿（6 通过）；断连等待用例先红（1 失败 / 2 通过，不能收到关闭终态），接入 bridge.closed 后 3 通过；没有通过固定睡眠推断运行终态。
- 变异：将 `historyMessageFor` 的完整提问数量校验改成 `false ||`，定向用例 1 失败 / 4 通过，证明不完整投影不会被误当可操作身份。已逐字节还原，SHA-256 为 `503d5d1d9d999bd1ddf997a7327b8f624ca2206a956c2612952b2bb4418f7703`，还原后包含该文件的 23 条 app 用例通过。日志 `/private/tmp/q1-ui-mutation-final.log`。
- `git diff --check` 通过；`pnpm-lock.yaml` 无改动。阶段检查 `sumi run check` 为 `PASS check#r20261127095303827-b5d228`，仅 5 条集成基线受保护路径 info、无 next；回执落盘后再执行最终检查并记录下方。
- 回执落盘后的最终检查：`PASS check#r20261127095646291-3491a9`（delta，退出 0，无 next），仅相同 5 条集成基线受保护路径 info。检查通过不覆盖前述待真机与待发行重建项。
