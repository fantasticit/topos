# 提案：丰富预览与多 Agent 会话

## 背景

桌面端当前能直接预览图片、PDF 和媒体类型准确的文本，但大量 Markdown 与代码产物被标成
`application/octet-stream` 后只剩空降级页。Office 文档缺少渲染提供方；运行时启动的本地
网页仍被交给系统浏览器；子代理与团队成员虽有运行卡片，却没有一个供用户定向追问、供 Agent
互相发送临时消息的会话面。

## 范围

1. 直接预览 UTF-8 文本、Markdown 与常规代码文件，媒体类型不可靠时按文件名补判。
2. 为 PDF、电子表格、演示文稿与文字文档定义可替换的转换提供方，不把格式知识塞进 core。
3. 在对话页右侧增加受控浏览器预览，接收运行时显式发出的 URL 预览请求。
4. 增加会话级多 Agent 消息账本，使用户与 Agent、Agent 与 Agent 可按参与者定向沟通。

## 非目标

- 不承诺任意互联网网站都能嵌入 iframe；站点的 CSP 与 `X-Frame-Options` 仍然有效。
- 不在 core 内置 LibreOffice、PDF.js、SheetJS 或任何具体格式渲染器。
- 不把团队聊天冒充共享知识；需要被后续任务依赖的结论仍写入团队黑板。
- 不为已经结束的一次性子代理伪造“可继续对话”。

## 分期

- 第一阶段：文本、Markdown、代码预览，本 change 内直接落地。
- 第二阶段：浏览器预览协议、宿主工具与右侧面板完整接线。
- 第三阶段：Office/PDF 提供方与预览缓存。
- ~~第四阶段：多 Agent 消息账本、投递器与协作会话界面。~~ **已撤销，见下。**

## 撤销：第四阶段（2026-09-01）

**第四阶段已实现的部分整个删除**，范围是 `@topos/host` 的九个 `collaboration-*` 模块、
`agent_message` 工具、`collaboration.list/history/send` 三个 RPC、`@topos/app` 的运行干预
面板与它那条 2 秒轮询。第一到第三阶段不受影响。

### 为什么

三条机理级的缺陷，逐条都是"修不好"而不是"没做完"：

1. **`subagent_ask` / `continuable` 从来没接上线。** 产线唯一的启动器
   （`@topos/plugin-subagent` 的 `suite.ts` 里 `launchOne`）返回的对象没有 `ask` 方法，而
   `SubagentLaunch.ask` 是可选的；于是账本那条追问路径必然落到 `subagent-not-found`。
   实测两次：在飞时得到「本进程里没有子代理 X 的会话」（**这句话本身是错的**，它就在本
   进程，只是驱动没实现），收尾后得到 `already-terminal`。`spec.mode` 在整个驱动里一次
   都没被读过——`one-shot` 与 `continuable` 是同一个东西。**没有一份用例覆盖产线路径**：
   `registry.test.ts` 那条"可续形态答得出追问"用的是自带 `ask` 的替身。
2. **干预消息的认领点在子代理已经干完活之后。** `claim` 在循环里只有一处
   （`@topos/core` 的 `loop/turn.ts`，条件是"这一步不欠工具结果"），而那正是模型不再调
   工具、准备交结论的那一步。于是 D6 定义的五个意图里，`adjust` / `context` / `redirect`
   三个机理性失效——消息送得到，但送到时那件事已经做完了。
3. **`progress` / `explain` 要求接收方用一个它没有的工具回复。**
   `interventionModelTextOf` 对这两个意图追加一句"用 `agent_message` 的 send 动作回复"，
   而派生运行的工具表要过 `expertScoped` 按专家白名单裁一刀（唯一豁免是 `blob_read`）。
   随仓 35 位专家**没有一位**声明 `agent_message`。用户永远停在"已送达，等待回复"。

还有一条不是缺陷而是**裁决冲突**：协议次版本 9 明令子代理的中间过程一条都不上线，
用户看到的只有一张"某专家运行中"的卡片。**对黑盒的干预是掷骰子，不是控制。** 本 change
从头到尾没有处理这个冲突。

D5 那条"推翻团队 D5"也一并作废：它给的新边界是"临时询问可以发消息、会被依赖的结论必须
写黑板"，而**发送方在发送的那一刻无法预知一句话事后会不会被依赖**。要求发送方预知未来的
规则等于没有规则，结果是黑板被慢慢架空，而没有任何一处会报错。团队 D5（成员之间只经
黑板）恢复为唯一有效的裁决。

### 换成什么

撤下来的预算换成两件事，另立 change：

- **派发前确认**：`subagent_start` 走审批门，卡片显示专家名与任务说明全文，用户可以拒绝
  并写理由，理由原样回给模型作为工具结果。押的是同一件事（用户的判断进入执行），但押在
  **信息优势还没耗尽**的那一刻——`SubagentSpec.task` 是子代理唯一的输入，产出质量的方差
  几乎全部来自它。**不做"用户直接改写 task"**：现有 `PermissionReply` 没有回传入参的格
  子，而为一个用例给通用审批机制开这个口子不划算；更要紧的是，用户改写会让模型的上下文
  与实际派出去的任务不一致，它对报告的解读就建在错误前提上。
- **可观察性**：子代理的完整日志早就落在 `<ws>/sessions/`（`childSessionIdOf` 可预测），
  但界面一个入口都没有——`isDerivedSessionId` 今天唯一的用途是把它们从列表里**过滤掉**。
  给一个只读的"展开看它干了什么"，比给一个发消息框有用得多，数据全在，只缺视图。

### 撤销时保留了什么

`UserMessageEvent.collaborationMessageId` 与协议次版本 22 关于它的说明**都不动**。协议
v1 冻结那条裁决是只增不减，且盘上已经存在带这个字段的日志。两处都留了后记，免得下一个
人把它当成遗漏顺手删掉——收回它要抬主版本。

### 已处理：论证依赖的那个死代码（2026-09-01）

上面第 1 条用「`subagent_ask` / `continuable` 从来没接上线」去论证撤销，而当时**那两样
原样留在树上**——用一个已知失效的东西论证撤销另一个，同时让它继续对模型撒谎。那条
不对称已经收掉：**追问与形态整个删除**，用户裁决，分支 `refactor/drop-subagent-ask`。

**删了什么**（复核后的实际删除面，比当初记的口子多两处）：

- `@topos/plugin-subagent`：`subagent_ask` 工具、它的入参形状与 `subagent_start` 的
  `mode` 入参；账本的 `askOne` 与 `SubagentSeam.ask` / `SubagentRegistry.ask` /
  `SubagentLaunch.ask`；`SUBAGENT_MODES` / `SubagentMode` 与 `SubagentSpec.mode` /
  `RunningSubagent.mode` / `SubagentRecord.mode`；`REPORT_DELIVERIES` / `ReportDelivery`
  与 `SubagentSpec.delivery`、`ReportInboxOptions.onWake`（**同样从来没有生产者**：
  `suite.ts` 调 `createReportInbox()` 不传 `onWake`、`inbox.submit(report)` 不传投递方式）；
  `appendFollowUpQuestion`（零产线调用者）；`prompts/66-subagent.md` 里那句「追问走对应入口」。
- **错误码删了两个不是一个**：`not-continuable` 与 `already-terminal`。后者当初没记进
  口子里，而 `askOne` 是它**唯一**的抛出点——`askOne` 一删它就没有生产者了。
- 消费者一并处理：`@topos/core` 的 `TOOL_CATEGORIES`（`subagent_ask` 那一行）、
  `@topos/plugin-workflow` 的 `WorkflowSubagentMode` 与 `subagentMode` 入参、
  `@topos/plugin-team` 用例里那些字面量、`@topos/app` 的三张工具表
  （图标色调、中文名、入参摘要）。

**保留了什么**，两条，各有各的理由：

1. **`WorkItem.assignee.params.mode` 读得出来。** 工作项是持久数据，盘上已经有一批
   `params: { expert, mode }` 的记录。`subagentAssignee` 不再写这个键，而
   `subagentParamsOf` 的判据收窄成只有一条——`expert` 是不是字符串，**多出来的键一律
   不管**。顺手把"有没有我不认识的键"也算进判据，等于让每一次删字段都变成一次静默的
   历史数据失效：那些项从此认不出是子代理，不进枚举、不算深度，而没有任何一处会报错。
   `registry.test.ts` 的「历史记录里的形态键」一节钉住这条，另带一条对照
   （`expert` 不是字符串仍旧认不出来）。
2. **协议的 `SubagentStartedEvent.mode` 与 `SUBAGENT_VIEW_MODES` 一个字不动。** 与
   `UserMessageEvent.collaborationMessageId` 同一条裁决：协议 v1 只增不减，次版本 9
   已经公示，盘上存在带 `mode: 'continuable'` 的历史帧。唯一的生产者
   （`suite.ts` 的 `launchOne`）改成恒发 `one-shot`——那不是编一个默认值，是一句实话：
   今天派出去的每一个子代理都是干完即止。后记写在 `protocol/subagent.ts` 与
   `protocol/version.ts` 次版本 9 那一条上，免得下一个人把它当遗漏顺手删掉。
