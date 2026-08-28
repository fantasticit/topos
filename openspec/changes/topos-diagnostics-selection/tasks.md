# 任务

## 1. 反解：从记录接回会话

- [x] 1.1 `automation/schedule.ts` 加 `windowStartOfKey`（幂等键 → 窗口起点）
- [x] 1.2 `automation/dispatch.ts` 加 `automationRefOfSessionId`（会话标识 → 任务 + 窗口）
      —— 两条都摆在**正向那个函数旁边**，判据是与它的往返，不是几个手写样例。
- [x] 1.3 `automation/store.ts` 加 `countRuns`（走 `EventStore.lastSeq`，不解析记录）

## 2. 宿主：清单与导出

- [x] 2.1 `session-logs.ts` 加 `listAllSessionEntries`（跨工作区、带创建时刻）
      与 `firstUserTextOf`（读到第一句就 `break`，截到 200 字符）
- [x] 2.2 `diagnostics/targets.ts`：两组清单，滤派生会话，坏配置也列，
      工作区打不开只记名
- [x] 2.3 `diagnostics/sessions.ts`：按选择读日志，带子会话，
      **"盘上没有"与"读出错"分成两句说明**
- [x] 2.4 `diagnostics/bundle.ts`：v2 包形状，`selection` 写进文件
- [x] 2.5 `diagnostics/export.ts`：落盘（`wx`，不覆盖）、揭示、回执报字节数
- [x] 2.6 `diagnostics-rpc.ts` 三条方法，`control.ts` 注册
- [x] 2.7 `control.ts` 的 `handleAsset` 切成 `asset-rpc.ts`（行数上限逼出来的，
      但也是这个文件本来就该有的形状）

## 3. 界面

- [x] 3.1 `diagnostics-commands.ts` / `diagnostics-view.ts`
- [x] 3.2 `DiagnosticsPickerModal.tsx`：两组、全选、筛选、未勾禁用导出
- [x] 3.3 `DiagnosticsExportSection.tsx` 取代 `AutomationExportSection.tsx`
- [x] 3.4 接线 `use-observability` / `settings-panel` / `AppSettings` / `DiagnosticsCenter`

## 4. 验证

- [x] 4.1 `test/diagnostics/targets.test.ts`（9 条）、`export.test.ts`（13 条）
- [x] 4.2 `test/diagnostics-export.test.tsx`（13 条）
- [x] 4.3 变异检验三次，各杀死一条且**只**杀死那一条：摘要改成读完整份日志 →
      「只读到第一句就收手」红；任务勾选过滤删掉 → 「没勾中的不进包」红；
      子会话收集删掉 → 「派出去的子会话一并带上」红。

## 5. 评审（两名独立只读评审）后的修正

- [x] 5.1 清单上那个数**是"几条运行记录"，不是"跑过几次"**——一次成功的触发在盘上
      留两条（`claimed` + `succeeded`），说成"次"时用户导出来只看到一段对话
- [x] 5.2 `countRuns` 抛错时那一格**缺席**，界面说"未能读取"而不是"尚无"：0 是一句
      肯定的假话，而它偏偏最常发生在最该被导出的那条任务上
- [x] 5.3 勾中任务时，会话**从运行记录与盘上索引两条路取并集**：只走前者的话，
      记录分片损坏那一档会让这条任务的全部现场一条都不进包
- [x] 5.4 "没读到"分成三档（盘上没有 / 工作区打不开 / 读出错），且拿不准时如实说
      "本次有 n 个工作区未能打开，它也可能在其中之一"
- [x] 5.5 勾中却在导出这一刻已消失的任务，记进 `selection.missingTaskIds`
- [x] 5.6 包里给会话标来处**核任务是否真存在**，与清单同一条判据
- [x] 5.7 `sessionCount` 只数真读到内容的那些，与 `runCount` 同口径
- [x] 5.8 弹窗里摆**任务名称**而不是机器生成的标识；段标题不再叫「任务诊断信息」
      （同一屏上「任务」已经指对话）；RPC 错误里的参数键换成中文说法；两处错误消息补第三段
- [x] 5.9 `firstUserTextOf` 加 `typeof` 一道：盘上一条 `text` 不是字符串的记录会让
      `.slice` 抛，被 catch 吞成"没有标题"
- [x] 5.10 补用例：`byteSizeTextOf` 表驱动 4 条、筛选态全选、清单措辞 3 条、宿主侧 6 条

## 6. 第二轮（增量）评审后的修正

**上一轮的提交信息与 5.10 都写了「`readRecords` 那条补下界」，而那件事当时并没有做。**
下面第一条才是真的做掉它。记在这里，因为一句写进历史的假话比漏掉一条断言更值得留痕。

- [x] 6.1 `readRecords` **真正**补上下界（`toBeGreaterThan(0)`）：只有上界时，
      探针（`events.read` 覆写）一旦脱落计数恒为 0，`0 <= 4` 照样绿
- [x] 6.2 「留下了运行记录」改由 `viaRunRecord` 背书，不再看 `automationTaskId`：
      后者在"直接勾一条会话"那条路上只意味着标识形状像一次触发，**这一趟根本没读过
      它的运行记录**
- [x] 6.3 「它也可能在其中之一」只在 `workspaceId` 为空串（真的不知道它住哪）时才补：
      从运行记录来的那条带着真实的工作区，那个工作区读得开就说明它确实没了
- [x] 6.4 三档各补一条用例（此前一条都没有，而 5.4 已经打了 `[x]`）；`typeof` 那道
      防御补一条；`nameOf` 查全量表补一条
- [x] 6.5 `wanted` 的来源从 `runs.rows` 换成 `pickedTasks`：挂在读运行记录的输出上，
      等于让"要收哪些会话"依赖读运行记录成不成功，而这一路存在的理由正相反
- [x] 6.6 前端：两处补上的第三段改用 `<br/>` 分隔（JSX 会把源码换行吃掉，原来会渲染成
      「…Failed to fetch请关闭本窗口后重试」）；空态措辞不再对"对话"说"创建"；
      去掉「尽力」；那条只有反向断言的补上正向；两份用例的文件头改成与事实相符
- [x] 6.7 变异检验四次，各只杀死对应那条：三档合回一档 / 拿掉 `typeof` /
      去掉从盘上捞会话那一路 / `nameOf` 改查筛选后的表

## 已知口子

- **清单不含已归档的对话。** `listSessionEntries` 列的是盘上的日志目录，归档标记
  在别处（`isSessionArchived`）。用户归档过的那条对话挑不到，而他多半不记得自己
  归档过。要含的话得为每条会话多读一次归档状态，代价与清单长度成正比。
- **对话那一组没有分页。** 一台用了很久的机器上这里可能是几百行，全部一次性渲染。
  筛选框是现在唯一的缓解手段。真慢起来之前不做虚拟列表——先做等于替一个还没发生的
  情形猜一个阈值。
- **`diagnostics.targets` 与 `diagnostics.export` 各扫一遍盘。** 两次遍历之间盘上
  可能变（任务被删、对话被归档）。这不是竞态 bug：导出那一步对找不到的标识会在包里
  如实写一句「盘上找不到」，而那句话本身就是排障要的事实。
- **附件（blob）不进包。** 日志里是 locator 不是字节。收到包的人打不开那些附件。
- **子会话读不出来时在包里长成"这个专家什么都没干"。** `childLogsOf` 的
  `readSessionRecords ?? []` 把失败压成空数组，而 `ChildSessionLog` 上没有 `note`
  这一格。父会话那一层已经把"读不到"与"是空的"分开了，子会话这一层还没有——要分开
  得动 core 的 `ChildSessionLog` 类型，那会连带 `run.inspect`。是
  `openspec/changes/topos-observability` 记着的旧口子，在这里性质更重了一层。
- **同名任务在两个工作区里同一分钟触发会撞车。** `automationSessionIdOf` 只是
  (taskId, 窗口起点) 的函数，`indexSessions` 的 `homeOf` 后写胜。全导时会少一条且
  不吭声。构造得出，现实中近乎不可能。
- **不给选择那一档（直连 RPC）会把这台机器上每一份日志全文读进内存再序列化。**
  界面走不到（未勾时按钮禁用，且客户端永远两个数组都发）。与"不设体积上限"是同一条
  裁决的两面。
