# 任务

> 背景见 `proposal.md`，裁决见 `design.md`。每一条必修都做了变异检验，红了几条记在条目里。

## 1. 派发前确认

- [x] `SubagentToolsOptions` / `SubagentSuiteConfig` 接一个可选的 `ask`，不给即整块不装
- [x] `subagent_start` 在解析专家名之后、建容器项之前求证；不同意即 `command-failed`，
      理由原样进工具结果
- [x] 桌面组合根把 `runWiringOf` 那份 `ask` 传下去
- [x] 命令行组合根：`respondersOf(channel).ask` 经 `pluginWiringOf` 递下去——**接上了**，
      配套裁决见 `design.md` D6（非交互模式恒回 `unavailable`，那一档照常派）
- [x] `prompts/66-subagent.md` 与 `subagent_start` 的工具描述：告诉模型被拒绝时先改任务说明，
      不要换个说法重试（**文件名是 `66-`**；`tools.ts` 与 `prompts.test.ts` 的注释里那个
      `34-subagent.md` 是陈旧写法，顺手改准）
- [x] 用例：同意后照常派 / 不同意时树上零记录 / 码是 `command-failed` / 理由原样回传 /
      不给 `ask` 时行为一字不变 / `unavailable` 照常派

## 2. 子代理可观察性

- [x] 核实 `session.replay` 对派生会话可直接复用——**能，源码一行没动**；两条 host 用例
      钉住「回的是子代理自己那次运行」与「落点上没有日志时回空回放而不是错误」
- [x] 子代理卡片上的只读入口，挂 `ProcessShell` 的 `pinned` 槽（**不进折叠区**：收尾的卡
      默认收起，而那正是最需要这个入口的时刻）
- [x] 只读转录视图复用 `ReplayRunCard`；四档降级各说各的（正在读 / 读不出来 / 读到了但空 /
      读到了）
- [x] `@topos/plugin-subagent/session-id` 窄入口（**零 import**，webview 引得动），
      白名单只放行这个子路径、不放行裸包名
- [x] 用例：拉的是子代理自己的会话标识（钉住 `childSessionIdOf` 的拼法）/ 在飞与已收尾
      两种状态下入口都在 / 拉不到时明确降级

## 3. 历史会话里的子代理（`design.md` D7 / D8）

- [x] 端到端复现那条限制：`subagent.*` 是 agent 事件不落盘，`replayEvents` 把落盘的
      `subagent.report` 扔进 `default` 分支，投影出的通用 notice 还被
      `MUTED_NOTICE_PREFIXES` 静音——历史里那次派出只剩一张工具卡
- [x] `session/replay.ts` 加 `case 'subagent.report'`，**只搬运日志里真有的四样**
      （`id ← subagentId` / `status` / `summary ← text` / `locator`），不写 `parentId`、
      不写任务、不写开始时刻；**不抬协议次版本**
- [x] `dispatchToolIds` 的让位闸从「有没有子代理行」收紧成「有没有一行带 `workTitle`」：
      历史里工具卡**必须留着**——投影出的子代理行只有终态与报告正文，而「派的是谁、派去
      干什么」还在工具卡的入参里，让位等于把唯一说得清来龙去脉的那半块抹掉
- [x] 顺带堵上一个更隐蔽的坑：旧闸是整个 assistant 块粒度的，历史里两次派出只有一次留下
      报告时，它会让**两张**工具卡一起让位

## 4. 评审收口：派发前确认那一块

- [x] **S1（高）桌面端「回车 = 同意」**：选项改成 `[暂不执行, 开始执行]`。
      断言落在**顺序**上不落在标签上。变异（换回顺序）→ **红 1 条**；
      另一条用例钉住它依赖的前提（默认高亮 = `choices[0]`），变异 → **红 2 条**。
      **发现**：先试的变异 `useState(0)` → `useState(1)` 杀不死——`useEffect` 挂载时无条件
      `setActive(0)`，初值根本不起作用，真正的落点是那个 effect
- [x] **S2（高）无人值守永久卡死**：`run-driver.ts` 抽出 `askResponderOf`，
      `submit.preapproval !== undefined` 时返回恒回 `unavailable` 的应答方。
      判据核实：`preapproval` 全仓**只有** `automation/dispatch.ts` 给，控制面 `submitFrom`
      不接这个参数，队列两条路也拒收——**没有第二条路带它**。
      变异（拿掉那条分支）→ **红 1 条，形态正是死锁本身：30 秒超时**
- [x] **S3（中）确认卡带上判断依据**：`resolveExpert` 的返回值不再丢弃，简介与执行权限带进
      正文（零额外 IO）。档位翻成那张唯一档位表上的词；`toolNames` **刻意不摆**（一串内部
      标识抛给用户违反 `rules/user-facing-copy.md` 第一条，而它要回答的问题已由执行权限那
      一格答完）。变异（整段不摆）→ **红 1 条**；（把 `mode` 原样抛出）→ **红 2 条**
- [x] **S5（中低）判定顺序没被钉住**：顺序不动，补一条用例——`retry_of` 指着不存在的记录时
      一次都不打扰用户。变异（把提问提到重发判定之前）→ **红 1 条**
- [x] 三处不实注释改准：`SUBAGENT_DISPATCH_CHOICES`（界面把 id 原样回递、产线零引用）、
      `suite.ts` 的 `signal`（**今天一次都没被兑现**，两个组合根的应答方都丢掉
      `context.signal`）、`reasonOfAnswer` 的 `choiceIds` 缺口（**顺手守住了**，变异 → 红 1 条）

## 5. 评审收口：可观察性那一块

- [x] **空态文案对已收尾的卡说了永远不会兑现的下一步**：按 `frozen || isDoneStatus(status)`
      分两句。可达路径是真的——用户在专家配置解析完成**之前**按停止，子会话日志从未存在，
      而卡片与入口照样在。变异（恒取任一档）→ 各 **红 1 条**
- [x] **「只读」守卫杀不死它要挡的变异**：`querySelectorAll('input, textarea')` 挡不住
      `<Button onClick={interrupt}>`，而"中断"恰恰是最像会被请回来的一个。改成先断言
      控件集**非空**（否则下一条在空集上恒真），再断言无一缺 `aria-expanded`。
      变异（加一个不带 `aria-expanded` 的按钮）→ **红 1 条**
- [x] 三个存活变异补上有区分力的断言：`defaultOpen`（造两次运行，一次分不出全开全关）、
      对账口（两个数刻意不相等）、`sandboxRemedy=""`（同一用例里证明给一段话时条数会变多）

## 6. 收口

- [x] 变异检验：四块合计二十余发，逐字节还原并 `shasum -c` 校验
- [x] `pnpm build` / `pnpm lint` / `pnpm typecheck` / 受影响包的 `vitest run` 全绿

## 已知口子

> 下面几条都核实过、不是推测。

- **一次分工派多个专家会连续求证多次。** 本期不做开关，理由见 `design.md` D5。
- **`continuable` / `subagent_ask` 仍是死代码**，本 change 不碰它们的去留
  （撤销那份 change 的「已知口子」里立过存照）。
- **命令行上「输入 1 回车」会被判成拒绝、且理由是 `"1"`。** 这道题带 `allowCustom: true`，
  那时选项要写成 `:1` 才算选中，而用户最自然的写法是 `1`——它掉进自由文本分支 → 没有
  `choiceId` → 判成不同意 → `"1"` 被当作理由原样回给模型。**同一个终端里两道闸按法还不
  一样**：`skill_install` 不带 `allowCustom`，提示是「按序号选择」。
- **命令行那侧的接线没有真用例。** 现有用例断言的是「非交互下照常派」，而**把
  `runtime-capabilities.ts` → `pluginWiringOf` 那条 `ask` 整个拆掉，它同样绿**——非交互
  模式下不接线与接了线回 `unavailable` 的结果一模一样。真正走通「组合根 → 工具 → 应答通道
  → 模型历史」的只有桌面那条。补它要给命令行那侧造一个**会作答**的 `onPrompt`。
- **只读守卫只覆盖 overlay 子树。** 今天 `footer={null}`、`title` 是纯文本，所以 overlay
  就是弹窗的全部内容；将来有人把回写控件放进 Modal 的 `footer` 或自定义 `title`，这条用例
  不会红。扩到整个 `.ant-modal-content` 要为 antd 自己那个不带 `aria-expanded` 的关闭按钮
  开例外——那等于把断言绑在 antd 的内部类名上。
- **收起的历史卡片，摘要行是那段包裹说明**，里面带着一个不透明的子代理标识，而
  `process-names.ts` 明写禁止把它摆给用户看。治本要么解析包裹格式（D7 明确否掉），要么让
  `subagent.report` 这条会话事件把结论与包裹分开落盘——后者是会话事件的形状变更。
- **`topos replay` 那一路现在什么都不显示。** 命令行的 `translateEvent` 对三个 `subagent.*`
  一个分支都没有。补分支会**同时改变实时 `topos run` 的输出**（把整段报告打进终端），
  是一次独立决定。
- **历史卡片上没有专家名。** 日志里有 `expert`（次版本 14 增补），但线上的
  `SubagentReportEvent` 没有这个格子。一条历史里派过两位专家时，两张卡靠报告正文区分，
  不靠名字。

### 这几轮顺带看见、同样没修的

- **`skill_install` 的确认卡有一模一样的 S1 问题。** `install-tool.ts` 把同意排在
  `choices[0]`，注释上也写着那句同样不成立的「回车不该等于同意」。桌面上一个回车就把技能
  装了。**没有并进这一轮**：那是另一个包、另一次改动的欠账。
- **无人值守下的 `permission` 通道仍然会永久挂起。** S2 那道闸只管 `ask`；边界拦截走的是
  `AgentConfig.permission`，它在 `run-driver.ts` 里照旧 `parkPermission`，而定时任务那份
  预批准的 `allowedViolations` 恒为空表——任何一次边界穿越都会走到那条 park 上，死法与 S2
  一字不差。**没有并进这一轮**：`ask` 那一档"问不到人就当没有通道"有明确的降级语义，
  而审批那一档的降级是"拒绝还是放行"，那是一次真正的安全裁决，不该顺手做掉。
