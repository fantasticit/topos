# UX v6 合并主干冲突回执（2026-11-30）

## 执行边界

按用户明确指令，只处理指定 12 个冲突文件及本回执。不执行 git add、commit、merge、merge --abort 或其他对本工作区的 git 写操作；不修改守卫实现。不修改 packages/topos-ui/package.json 与 pnpm-lock.yaml。索引继续保留合并未解决状态，交指挥审阅并标记解决。

本次是已有两侧实现的合并维护，不增加新产品界面设计；UX v6 的设计依据沿用本 change，主干图片加载与会话性能设计依据沿用对应已合入的 change，不把本回执充作事前设计。

- HEAD：`35c74593fbeb4a7ef94ab33cad1cbe08538c62d3`
- MERGE_HEAD：`cc6daa8ba49afbed84bc701104bb9cb10d551db6`
- 共同基点：`76b54dbee9622bef9e8e22b5dbdb903d765408e2`
- 每个文件均执行两侧 `git log --oneline -3 <侧> -- <文件>`，并提取共同基点到两侧的 diff，结合冲突段与自动合并后的完整调用路径核对。
- 已执行 Sumi task 与 context。此任务无新需求或新增产品边界，按用户给定范围执行。

## 逐文件意图与取舍

| 文件                                                                                 | UX v6 / HEAD 意图                                                                            | 主干 / MERGE_HEAD 意图                                                                     | 合并取舍                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `control/rules/core-modules.json`                                                    | UX v6 各轮核心登记、Windows 必填契约和专项验收。                                             | 消息生命周期、冷回放恢复、消息时序等新增登记。                                             | 对 vitest 按 sources + workspace 合并，测试数组取并集；BDD 与冒烟集保留两侧登记。最终 86 个 vitest 条目，全部显式含 windowsTests；两侧登记及测试目标的包含关系已脚本核对，tools 的 Windows 契约用例通过。 |
| `packages/topos-app/src/app/composition/live-state.ts`                               | 拆出历史快照与错误状态模块，readySessions 控制切换等待；保留用户发送选择与输入标识。         | hydrate 按工作区合并，冷回放先清理旧转录、运行台账与待物化状态，避免旧内容重现和重复恢复。 | 保留分支模块化导入与 readySessions，使用主干 hydratedSessions 和 sessionsWorkspaceId；保留 beforeHistorySnapshot 权威前缀重建，两侧历史快照路径并存。                                                     |
| `packages/topos-app/src/app/shell/AppSidebar.tsx`                                    | 任务视图筛选排序、置顶项不受默认条数裁剪、UX v6 侧栏和图标。                                 | 会话裁剪结果以 useMemo 稳定引用，减少下游重绘。                                            | 对分支原有 taskViewSessions 和 pinned 过滤结果使用 useMemo；不退回主干单纯 slice，以免置顶项被裁掉。                                                                                                      |
| `packages/topos-app/src/app/shell/SidebarWorkspaceGroups.tsx`                        | 隐藏会话过滤、自定义任务分组、平台图标与 UX v6 操作入口。                                    | useMemo 稳定分组；按工作区单遍聚合，避免每组重新扫描全量会话。                             | visibleSessions 独立记忆化并供两种分组共用，工作区组也记忆化；保留主干单遍 Map 聚合和分支 SidebarTaskGroups、隐藏过滤及图标。                                                                             |
| `packages/topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx`       | 对话目录迁移到任务页装配，消息时间分隔、身份头像与伙伴回复样式、评论入口条件。               | ImageRevealContext 允许图片平滑加载；历史文件归属提取到专用索引，降低长会话投影开销。      | 保留 ImageRevealContext 包裹与历史文件索引；内部不重复挂载已迁移的目录；保留 MessageTimeSeparator、allowComment 与身份呈现，footer 留在主干位置。                                                         |
| `packages/topos-app/src/features/conversation/ui/transcript/ConversationOutline.tsx` | 目录进入头部菜单 portal、用户消息列表、历史定位接线与焦点恢复。                              | memo 避免输入变化时无效重画目录。                                                          | 保留 UX v6 全部入口和导航行为，补入 memo 导入并保留主干 memo 包装。                                                                                                                                       |
| `packages/topos-core/src/protocol/version.ts`                                        | 原次版本 3 登记公开输入结构化终态、可恢复读取与 run.model.source。                           | 次版本 3 登记工具正文稀疏替换收据，4 登记工作集视图提交。                                  | 主版本仍为 2、sessions-v2 目录不变；保留主干 3、4 的编号，把分支新增能力登记为 5，最终 2.5。三个增量均允许旧端忽略，按 project-architecture.md 规则不抬主版本。                                           |
| `packages/topos-core/src/session/derive.ts`                                          | 模型历史在 upToSeq 截止后应用 filterHistoryRecords，修订遮蔽生效且旧截止点不受后来修订影响。 | 工具正文收据、工作集 view commit、来源可见性、覆盖与恢复映射以及投影性能优化。             | 保留 receipts Map 和完整主干视图逻辑，对 cutoff 后的 visibleRecords 仍先应用分支修订过滤，再进入物化与投影。两侧语义各做一次变异检验，分别杀死 1 条、5 条用例并逐字节还原。                               |
| `packages/topos-core/src/session/fork-rebase.ts`                                     | 历史修订扩展记录的 removedSeqs 随 fork 映射到子会话序号。                                    | 视图编辑与工具正文收据的来源会话、基准和引用序号随 fork 重映射。                           | 两侧 import、rebaseExtension 中的历史修订处理、rebaseEvent 中的 core 事件处理全部保留，互不替代。                                                                                                         |
| `packages/topos-core/test/protocol/increments.test.ts`                               | 次版本增量登记与公开输入结构化终态的计数。                                                   | 工作集两次增量后的次版本计数。                                                             | 显式注释登记 3、4、5 三个增量，唯一精确断言更新为 5；主版本仍断言 2，未知类型与旧字段降级测试继续保留。                                                                                                   |
| `packages/topos-host/src/session-logs.ts`                                            | readTaskTitle 的统一标题优先级：用户命名、插件展示、自动标题、首条用户文本。                 | 每批最多 8 条并发读取展示和标题，输出保持输入顺序，避免 IO 瀑布。                          | 在主干批处理内调用分支 readTaskTitle；保留召唤、插件展示与统一标题的先后依赖，不用插件标题直接返回绕过用户命名。                                                                                          |
| `packages/topos-plugin-acceptance/test/package/tool-descriptor-coverage.test.ts`     | 发行能力调整、撤销旧能力后工具集合精确计数为 54，完整描述欠账为零。                          | 新增历史检索工具 context_search，同样有完整展示声明，主干工具计数也为 54。                 | 合并后实际 manifest 集合为 55，精确断言登记为 55；空缺名单与零欠账断言不变，未放宽守卫或增加豁免；该用例已通过。                                                                                          |

## 验证记录

| 检查                       | 结果                                                                                                                                                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| core 类型检查              | 标准 typecheck 通过                                                                                                                                                                                            |
| host 类型检查              | 标准 typecheck 通过                                                                                                                                                                                            |
| app 类型检查               | 首轮暴露合并时遗漏 visibleSessions；补回共享记忆化变量后标准 typecheck 通过                                                                                                                                    |
| ui 类型检查                | 标准 typecheck 通过                                                                                                                                                                                            |
| tools 类型检查             | 标准 typecheck 通过                                                                                                                                                                                            |
| plugin-acceptance 类型检查 | 标准命令读取旧 core dist，报缺少新增导出。将当前 core 编译到 /tmp 并仅在临时 tsconfig 覆盖 core 声明路径后，完整 noEmit 类型检查通过（退出码 0）；仓库配置与 dist 均未修改。标准命令仍须指挥刷新构建产物后复跑 |
| core 相关单测              | 56 文件、564 条通过                                                                                                                                                                                            |
| app 相关单测               | 60 文件、160 条通过；修正 visibleSessions 后侧栏专项另跑 3 文件、15 条通过                                                                                                                                     |
| host 相关单测              | 5 文件、17 条通过；2 文件、25 条因沙箱禁止监听端口失败，见下方复跑命令                                                                                                                                         |
| ui 单测                    | 9 文件、26 条通过                                                                                                                                                                                              |
| plugin-acceptance 单测     | 工具描述登记 1 条通过；2 个宿主接线文件的 8 条用例因沙箱禁止监听端口失败                                                                                                                                       |
| tools 相关单测             | 3 文件、185 条通过，含全部核心登记显式 Windows 测试集且目标存在的契约                                                                                                                                          |
| Sumi 总检查                | 首次调用持续无输出后中断（退出码 130）；再次以 45 秒超时执行，仍无输出，已终止该子进程。没有通过结论，交指挥复跑；未修改检查配置                                                                               |
| 冲突文件 ESLint            | 退出码 0，零警告                                                                                                                                                                                               |
| 冲突文件格式与空白检查     | Prettier 已限定于 12 文件；git diff --check 无输出                                                                                                                                                             |

实际命令：

```sh
pnpm --filter @topos/core --filter @topos/host --filter @topos/app --filter @topos/ui --filter @topos/plugin-acceptance --filter @topos/tools --workspace-concurrency=3 run typecheck
# 首轮 app 失败后，修正并补跑剩余包：
pnpm --filter @topos/app --filter @topos/plugin-acceptance --workspace-concurrency=2 run typecheck
pnpm --filter @topos/core exec vitest run test/protocol/ test/session/ test/loop/context-preparation.test.ts test/loop/history-receipts.test.ts test/loop/tool-output.test.ts
pnpm --filter @topos/app exec vitest run test/app/composition/ test/app/shell/ test/features/conversation/
pnpm --filter @topos/app exec vitest run test/app/shell/sidebar-task-mode.test.tsx test/app/shell/sidebar-visibility.test.tsx test/app/composition/sidebar-sections.test.tsx
pnpm --filter @topos/host exec vitest run test/session-list-performance.test.ts test/session-list-workspace-scope.test.ts test/reopen-materialized.test.ts test/history-replay.test.ts test/history/ test/task-organization.test.ts
pnpm --filter @topos/plugin-acceptance exec vitest run test/package/tool-descriptor-coverage.test.ts test/host/message-lifecycle-attach.test.ts test/host/message-lifecycle-run.test.ts
pnpm --filter @topos/ui test
pnpm --filter @topos/tools exec vitest run core-test-plan.test.ts affected-tests.test.ts affected-tests-receipt.test.ts
```

### 核心变异证据

1. 临时去掉 deriveMessages 的历史修订过滤：history-revision.test.ts 的 1 条用例失败、2 条通过，错误明确多出被删除的来源序号 2。逐字节还原后 3 条通过。
2. 临时去掉 applyToolReceipts 调用：tool-output-receipts.test.ts 的 5 条失败、20 条通过。逐字节还原后 25 条通过。

变异前后的源文件逐字节比较一致，未保留任何变异。日志在本机 `/tmp/merge-mutation-history.log`、`/tmp/merge-mutation-receipts.log`。

### 环境阻断与指挥复跑

host 夹具把所有监听错误都折叠成“端口被占”，实际最小探针 `net.createServer().listen(0, '127.0.0.1')` 在本沙箱返回 `EPERM: operation not permitted`。这些用例未进入目标业务路径，不算行为验收通过。不得据此放宽夹具或守卫。

验收包的标准 tsc 配置没有 core 源码映射，使用 package exports 指向的旧 dist；旧 dist 缺少 replaceHistoricalToolOutputs 等新增导出。当前源码及 /tmp 新声明均有这些导出。隔离编译命令：

```sh
pnpm --filter @topos/core exec tsc -p tsconfig.build.json --outDir /tmp/topos-merge-core-dist
pnpm exec tsc --noEmit -p /tmp/merge-acceptance-tsconfig.json
```

临时配置继承验收包原 tsconfig，仅把原 paths 转成绝对路径并增加 core 的声明路径指向 /tmp 新构建（另显式指定原包 @types 目录）；不删除任何待检查文件或收窄 include。

请指挥在可监听本机端口的环境执行：

```sh
pnpm --filter @topos/core build
pnpm --filter @topos/plugin-acceptance typecheck
pnpm --filter @topos/host exec vitest run test/reopen-materialized.test.ts test/history-replay.test.ts
pnpm --filter @topos/plugin-acceptance exec vitest run test/host/message-lifecycle-attach.test.ts test/host/message-lifecycle-run.test.ts
node ./node_modules/@fantasticit/sumi/dist/bin.js run check
```

### 冲突标记扫描的边界

按指定表达式全仓扫描、排除 node_modules，未残留真实冲突标记，但宽松表达式 `^(<<<<<<<|=======|>>>>>>>)` 命中了第三方原有资产的两行装饰性分隔线：

- `packages/topos-experts/assets/equity-research/skills/initiating-coverage/references/task1-company-research.md:360`
- 同文件第 413 行。

两行均为连续 38 个等号，不是七等号的冲突分隔符；HEAD 原文件即存在。本任务禁止改动该资产，故没有为了制造“零命中”改它。排除该第三方资产目录后同表达式零命中；按精确冲突边界扫描全仓也零命中。不能把宽松表达式原样扫描说成零命中。

## 两侧最近三条提交（逐文件证据）

### `control/rules/core-modules.json`

MERGE_HEAD：

```text
8cf61a1be fix(conversation): 修复消息补发、快照恢复和异常收尾的五类缺陷
977a1106a fix(conversation): 避免重开会话重复恢复已接收回复
e93c48e30 fix(conversation): 修复并发发言的消息重排
```

HEAD：

```text
35c74593f fix(desktop): 第 27 轮：xterm 交互终端与复制粘贴、轨迹入口与抽屉、助手对话置底与切换不闪烁、分节间距、隐私屏遮挡、更新说明 Markdown、模型菜单与思考档位、品牌更名梅莉、性能测量工具；修复推送门禁登记回归
f697dddb6 fix(desktop): 第 26 轮：存储扫描终态、抽屉边距与分节间距、伙伴能力开关生效、卡片溢出、侧栏伙伴卡片抖动、第 25 轮复审残差；终端授权崩溃诊断
4a1262be8 fix(desktop): 第 25 轮：修复壁纸不可见与可见度行抖动、删除持续目标插件、第 24 轮复审残差
```

### `packages/topos-app/src/app/composition/live-state.ts`

MERGE_HEAD：

```text
ce1b80a69 Merge pull request #440 from fantasticit/fix/external-message-order
8cf61a1be fix(conversation): 修复消息补发、快照恢复和异常收尾的五类缺陷
ce51fa1b9 perf: 优化桌面目录切换、长会话渲染与图片加载
```

HEAD：

```text
35c74593f fix(desktop): 第 27 轮：xterm 交互终端与复制粘贴、轨迹入口与抽屉、助手对话置底与切换不闪烁、分节间距、隐私屏遮挡、更新说明 Markdown、模型菜单与思考档位、品牌更名梅莉、性能测量工具；修复推送门禁登记回归
15b876f64 fix(desktop): 第 24 轮复跑回归：拆循环依赖、恢复设置分区吸顶、表面 token 合规
5b50a5b4c fix(desktop): 第 24 轮：供应商网格重做、弹窗居中、滑块拖拽、工具条对齐、删除更多菜单、伙伴记忆与能力页整理
```

### `packages/topos-app/src/app/shell/AppSidebar.tsx`

MERGE_HEAD：

```text
ce51fa1b9 perf: 优化桌面目录切换、长会话渲染与图片加载
e2048773d 功能：新增橡皮管动画主题并接通原站控件
6b5023007 feat: 显示桌面版本并发布完整安装包
```

HEAD：

```text
35c74593f fix(desktop): 第 27 轮：xterm 交互终端与复制粘贴、轨迹入口与抽屉、助手对话置底与切换不闪烁、分节间距、隐私屏遮挡、更新说明 Markdown、模型菜单与思考档位、品牌更名梅莉、性能测量工具；修复推送门禁登记回归
2f7821be2 fix(desktop): 第 23 轮复审残差：自动化时间区、引导背景隔离、用户卡设置与版本、公共底栏
69c31a5a3 fix(desktop): 第 21 轮复审残差：插件浮层 token 解析、更多菜单回归、无供应商禁用态等
```

### `packages/topos-app/src/app/shell/SidebarWorkspaceGroups.tsx`

MERGE_HEAD：

```text
ce51fa1b9 perf: 优化桌面目录切换、长会话渲染与图片加载
e2048773d 功能：新增橡皮管动画主题并接通原站控件
ce7f0dd37 fix: 改善桌面端等待反馈与取消体验
```

HEAD：

```text
250d4bce4 fix(desktop): R16a 首页、侧栏、伙伴与壁纸表面审计问题修复
04a490ad3 Merge branch 'codex/ux6-r11b' into codex/desktop-ux-v6
fad8a4b48 feat(desktop): R11b 伙伴对话改由平台会话渲染并对齐 Cindy
```

### `packages/topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx`

MERGE_HEAD：

```text
80bf488d7 fix(conversation): 消除切换任务时输入框跳高并平滑显示图片
907c1b88e perf: 降低长会话文件归属与模型历史投影开销
ce7f0dd37 fix: 改善桌面端等待反馈与取消体验
```

HEAD：

```text
5b50a5b4c fix(desktop): 第 24 轮：供应商网格重做、弹窗居中、滑块拖拽、工具条对齐、删除更多菜单、伙伴记忆与能力页整理
250d4bce4 fix(desktop): R16a 首页、侧栏、伙伴与壁纸表面审计问题修复
41fec53cb feat(desktop): R14a 对话页、首页建议与输入框工作区对齐 Cindy
```

### `packages/topos-app/src/features/conversation/ui/transcript/ConversationOutline.tsx`

MERGE_HEAD：

```text
ce51fa1b9 perf: 优化桌面目录切换、长会话渲染与图片加载
e2048773d 功能：新增橡皮管动画主题并接通原站控件
c1c320f81 feat(ux): 改进小搭桌面交互与墨色控件
```

HEAD：

```text
b80dc39b9 feat(desktop): 应用菜单说明、对话目录、伙伴表单间距、移除涟漪与侧栏收起重叠
619ed254a feat(desktop): R15 用量环入框、伙伴顶栏精简、右栏记忆与终端授权
41fec53cb feat(desktop): R14a 对话页、首页建议与输入框工作区对齐 Cindy
```

### `packages/topos-core/src/protocol/version.ts`

MERGE_HEAD：

```text
c25f9ca61 feat(context): 接通可恢复工作集、原文摘要与统一预算
0996a5d80 feat(context): 保持旧会话兼容并稀疏替换历史工具正文
c98f09da9 fix(core): 延迟组的展开判定与退回留痕按第二轮审查修订
```

HEAD：

```text
6374e870c Merge branch 'codex/ux6-s9' into codex/desktop-ux-v6
d1642bb44 feat(diagnostics): 本机用量历史、诊断安全导出、组件版本与许可目录、外部能力未连接态
62a6cebc7 feat(automation): 结构化运行终态与恢复游标、定义引用 peer 与渠道摘要
```

### `packages/topos-core/src/session/derive.ts`

MERGE_HEAD：

```text
c25f9ca61 feat(context): 接通可恢复工作集、原文摘要与统一预算
0996a5d80 feat(context): 保持旧会话兼容并稀疏替换历史工具正文
907c1b88e perf: 降低长会话文件归属与模型历史投影开销
```

HEAD：

```text
f0d7548a6 feat(desktop): 会话历史修订与分叉、任务组织与检索、通知恢复、辅助调用与持续目标能力层
d456115c9 refactor(boundary): 平台文案改写为机制措辞并清空中性词欠账
d380775b4 docs(platform): 平台包注释与示例数据去掉技能、记忆、工作项等插件概念词
```

### `packages/topos-core/src/session/fork-rebase.ts`

MERGE_HEAD：

```text
c25f9ca61 feat(context): 接通可恢复工作集、原文摘要与统一预算
0996a5d80 feat(context): 保持旧会话兼容并稀疏替换历史工具正文
cfac30e88 refactor(plugin-context): 压缩事件与临近提醒改由 owner 写入，平台删除领域类型（硬切 C1）
```

HEAD：

```text
f0d7548a6 feat(desktop): 会话历史修订与分叉、任务组织与检索、通知恢复、辅助调用与持续目标能力层
cfac30e88 refactor(plugin-context): 压缩事件与临近提醒改由 owner 写入，平台删除领域类型（硬切 C1）
47bdf1312 refactor(core): 删除历史投影回执、canonical fallback 与 memory.injected（B1.4）
```

### `packages/topos-core/test/protocol/increments.test.ts`

MERGE_HEAD：

```text
c25f9ca61 feat(context): 接通可恢复工作集、原文摘要与统一预算
0996a5d80 feat(context): 保持旧会话兼容并稀疏替换历史工具正文
80c706fb1 feat(core): 延迟加载能力原语与 manifest 声明 declares.deferred
```

HEAD：

```text
62a6cebc7 feat(automation): 结构化运行终态与恢复游标、定义引用 peer 与渠道摘要
80c706fb1 feat(core): 延迟加载能力原语与 manifest 声明 declares.deferred
1ac23b6e3 feat(core): 多模态主模型下 Read 直接把图交给模型
```

### `packages/topos-host/src/session-logs.ts`

MERGE_HEAD：

```text
ce51fa1b9 perf: 优化桌面目录切换、长会话渲染与图片加载
622504471 docs(platform): 平台包注释与示例夹具去掉具体插件名与插件领域词
571baac18 feat(summon): 召唤引用开放化与团队装配回 owner（硬切 C6-3 / C6-4，G4 / G7）
```

HEAD：

```text
ab671f4b9 feat(conversation): 任务重命名、状态聚合、本机任务导入与任务工作面界面
622504471 docs(platform): 平台包注释与示例夹具去掉具体插件名与插件领域词
571baac18 feat(summon): 召唤引用开放化与团队装配回 owner（硬切 C6-3 / C6-4，G4 / G7）
```

### `packages/topos-plugin-acceptance/test/package/tool-descriptor-coverage.test.ts`

MERGE_HEAD：

```text
ddec2e2dd test(context): 更新完整声明工具的清单计数
5d5c1fd55 fix(calendar): 对齐公开入口与插件发行验收清单
707b052d8 Merge remote-tracking branch 'origin/main' into feat/office-render
```

HEAD：

```text
4a1262be8 fix(desktop): 第 25 轮：修复壁纸不可见与可见度行抖动、删除持续目标插件、第 24 轮复审残差
2eea01910 fix(ux-v6): 落实五项守卫裁决
5d5c1fd55 fix(calendar): 对齐公开入口与插件发行验收清单
```
