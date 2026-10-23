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
- [x] 这道闸**按助手块算**（`assistantSurface` 拿的是 `groupTurns` 切出来的块），
      混合场景里历史块与实时块各算各的。**这条前提没了就当场失效且不报警**，写进
      `dispatchToolIds` 的注释里
- [x] 订正：这里原先记着"顺带堵上一个更隐蔽的坑（旧闸会让两张工具卡一起让位）"，
      **那个说法不成立**。投影落地之前历史里一行子代理都没有，旧闸恒 false，两张工具卡
      本来就都在。它是 D7 自己引进来的坑、D8 在同一个提交里堵上——自洽，但不是"顺带
      堵上一个既存的坑"
- [x] **历史那张卡不摆摘要行**（`ProcessCard.tsx` 的 `processSummary`，判据同上）：
      历史行的 `preview` 是报告全文，首行那句包裹说明 71 字符、`SUMMARY_LIMIT` 是 80，
      一个字都截不掉，屏幕上于是常驻一串子代理标识；而标题此时已退到类别词、标签又被
      `tag === title` 吞掉。正文一个字不丢，仍在折叠区里
- [x] `protocol/subagent.ts` 的 `SubagentReportEvent.summary`：doc 上写明**它有两种来路**
      （实时是裸结论、回放投影是含包裹的全文）。**不为此抬次版本**（D7）
- [x] `cli/view/translate.ts` 补 `case 'subagent.report'`：投影落地之后 `topos replay`
      对这条事件**一个字都不打**（改动前它落 `default` 分支、至少还打得出一行通用提示），
      而 `replay.ts` 文件头自己写着两个宿主对同一段历史必须给出同一份呈现
- [x] 推迟这条分支的理由原先写的是"补分支会同时改变实时 `topos run` 的输出"。
      **事实准确，但立不住**：今天 `topos run` 对三个 `subagent.*` 同样一个字都不打，
      加这一支只会**增加**输出，不改掉任何既有的一行。核实过：受影响包全量用例无一条
      因此变红
- [x] 那一行的措辞：自己**不打子代理标识**（与 `process-names.ts` 同一条裁决），
      **有正文时原样透传、前面一个字都不加**，空结论那一支才把终态摆出来（用术语表的
      三个词），不打成一个悬着的空行；非正常收尾落 `warn`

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
      标识抛给用户违反 `control/rules/user-facing-copy.md` 第一条，而它要回答的问题已由执行权限那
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

## 6. 增量评审收口：这一轮自己引进来的四条

- [x] **`topos replay` 把同一句状态说两遍。** `subagentReportView` 从前无条件拼一句
      「子代理已完成，报告如下：」，而回放那条路的 `summary` 取自 `event.text`、自己就以
      一模一样的一句开头（`renderSubagentReport` 的产物），第二遍还带着 36 位标识。
      `summary` 两种来路在这里分辨不出来（D7 否掉了"解析包裹格式"），只能二选一：
      **选逐字重现**——`topos replay` 这一路要的就是它，凭空拼一句正是「投影不得凭空
      拼接」的另一面。空正文那一支没有正文可重现，仍旧把终态摆出来。
      变异（把前缀原样拼回去）→ **红 1 条**（新加的「有正文时原样透传」那条）
- [x] **`subagent.report` 这个码粘在报告最后一行的行尾。** 这是全仓第一条多行 note，
      而 `withDetail` 是按"整条只有一行"写的。落点选**在 `plainLine` 的 `note` 分支里
      按正文有没有 `\n` 分流**（不是把这一支的 `code` 拿掉）：码是给人 grep 的，拿掉就
      少了一条可搜的线；另起一行有先例（`artifact-published` 的取回命令）。
      变异（多行也走 `withDetail`）→ **红 1 条**；（单行也另起一行）→ **红 1 条**，
      两发各打中一条，正是这一对断言分开守的那两个方向
- [x] **`agent-identity.ts` 一处注释过时**：「它已经由摘要行（首行）与折叠区（全文）各
      摆过一次」——历史那条链上的摘要行正是上一个提交撤掉的。结论不变（折叠区还在），
      前提改准。上一个提交改了 `ProcessCard.tsx` 与 `process-card.test.tsx` 的同款说法，
      漏了这一处
- [x] **那条 CLI 护栏杀不死"删掉整个 `case`"这个变异**：正文退化成空串，空串自然不含
      标识——一条断言在空集上恒真。正向锚点（`view?.kind` + `toContain(结论)`）与否定
      断言并进同一个 `it`，两种变异互相兜底；再补一条"同一份结论换个标识、输出逐字
      相同"，堵住 `not.toContain` 挡不住的"拼一截标识前缀"。
      变异（删整个 `case`）→ **全包红 5 条，这一条在其中**（改法之前它在同一发变异下存活）；
      （把完整标识拼进正文）→ **红 2 条**；（只拼标识前 8 位）→ **红 2 条**——后者
      `not.toContain(完整标识)` 挡不住，靠的正是那句"换个标识、逐字相同"

## 7. 增量评审收口：清单上刻意留到下一轮的那四条

- [x] **`skill_install` 的确认卡是同一个 S1**：`install-tool.ts` 从前把同意排在
      `choices[0]`，注释里还写着那句同样不成立的「没有默认项——回车不该等于同意」。
      选项改成 `[暂不安装, 安装]`（措辞一并从「装 / 不装」抬到企业级），
      `SKILL_INSTALL_CHOICES` 与 `confirmRequest` 两处注释改准。
      断言落在**顺序**上不落在标签上。变异（换回顺序）→ **红 1 条**。
      **技能比子代理更不可逆**：子代理这一轮就收尾了，技能正文一直留在 `<home>/skills`
      里当此后每一次会话的行为指引
- [x] **命令行上「输入 1 回车」被判成拒绝、理由是 `"1"`**：修法选的是
      **让两道闸按法一致**——`subagent_start` 那道确认题**不再带 `allowCustom`**，
      于是终端上两道题都是「按序号选择」，`1` 当场选中第一项。
      **否掉的是另一条路**（让自由文本分支认纯序号）：`allowCustom` 的另一个产线
      消费者是 `@topos/plugin-mcp` 的 elicitation，它给**可选数值/字符串字段**问出来的
      题恰好是「`allowCustom` + 一个「不提供此项」辅助选项」，认纯序号会把用户填的
      数字 `1` 吞成「不提供此项」——一个他明明给过的值静默消失。这一条由
      `topos-cli` 的 `prompt.test.tsx` 反过来钉住（变异：把 `^:(\d+)$` 放宽成
      `^:?(\d+)$` → **红 1 条**）。
      **如实记下的代价**：命令行上这道题**不再收自由文本**，用户要说"哪里不对"得选
      「暂不执行」之后在下一轮说；确认卡末句因此跟着改（**改成什么见第 11 节**——
      这里第一版写的"并说明需要修改的地方"描述了一个两个宿主都做不到的动作，
      已在同一份收口里改掉）。**桌面那一侧一个字没变**——`ComposerChoiceCard` 的
      「其他补充」输入框根本不读 `allowCustom`。
      变异（把 `allowCustom: true` 加回去）→ **红 2 条**（`plugin-subagent` 1 条 +
      `topos-cli` 那条端到端 1 条）
- [x] **命令行那侧的接线补上真用例**：`subagent-dispatch-confirm.test.ts` 加一条
      **交互模式**用例——注入一个 `mount` 替身当界面，收到 `prompt-opened` 之后
      **逐键走 `applyPromptKey`**（`1` 然后回车），答案经 `onAnswer` 回到真应答通道。
      判据是「两次运行的产物不同」而不是措辞：对照组递的正是旧行为的形状（自由文本 `1`）。
      同一条里顺带钉住 `allowCustom === false` 与「按 2 映射到同意那个 id」——
      只守拒绝那一半的话，一个"两个键都判拒绝"的实现照样通过。
      **验收判据实测**：把 `runtime-plugin-wiring.ts` 里那一行 `ask` 拆掉 →
      新用例 **红 1 条**（`asked` 是空表），而原来那条非交互用例**照样绿**
      ——那正是这条口子说的现象
- [x] **实时那条路上 `failed` 与 `interrupted` 分得开了**：`view/translate.ts` 补
      `case 'subagent.status'`，落在新抽的 `subagentStatusView` 上。
      **只打非正常收尾那两种**：`running` 的那次派出工具行已经打过（带专家名与任务说明），
      `completed` 紧跟着的报告行就是它的结论——多打一行正是本轮刚撤掉的那个毛病。
      `reason` 只有这一条路带得出来（报告事件上没有这一格）。措辞守术语表、
      **自己不打子代理标识**。
      **`translateEvent` 的圈复杂度**：加这一支之后仍在 `max: 20` 之内（分支体整个搬进
      `subagentStatusView`，与上一轮 `runFinishedView` 同一手），**没有加
      `eslint-disable`**，`pnpm lint` 退出码 0。
      **输出行数**：只有 `topos run` 会多出这一行；`topos replay` **一行都不会多**——
      `session/replay.ts` 的投影只产 `subagent.report`，历史里根本没有 `subagent.status`
      （这与口子里写的"两者都会增加"不符，已核实）。受影响五个包全量用例无一条因此变红。
      变异：删掉整支 → **红 3 条**；让 `completed` 也占一行 → **红 1 条**；
      丢掉 `reason` → **红 1 条**

## 8. 收口

- [x] 变异检验：五块合计三十发上下，逐字节还原并 `shasum -c` 校验
- [x] `pnpm build` / `pnpm lint` / `pnpm typecheck` / 受影响包的 `vitest run` 全绿

## 9. 收口（后续）· 历史卡片上的专家名

> 「已知口子」里那条"历史卡片上没有专家名"**已收**，落地为**协议次版本 24**。D7 的后半
> （"专家名不上线，也不为它抬次版本"）随之被推翻，撤销标注与理由写在 `design.md` 的 D7
> 开头；D8 复核后**原样成立、闸一个字不改**，理由写在 D8 开头。

- [x] **协议开格子**：`protocol/subagent.ts` 的 `SubagentReportEvent` 增补**可选**的
      `expert`（不透明字符串，与 `SubagentStartedEvent.expert` 同源同义），
      `SubagentReportInput` 同步，构造器走既有的 `optional()`——**没点专家就不写这个键**。
      `PROTOCOL_MINOR_VERSION` 23 → 24，版本说明照既有条目写清"增补了什么、为什么、
      旧端忽略后仍能正常重放"。解码器**一条校验都没多**。
- [x] **实时那条生产路**：`plugin-subagent` 的 `suite.ts` 在 `onSettled` 里把
      `SubagentReport.expert`（账本收尾时原样带出的那一格）搬进 `subagentReportEvent`。
      不搬的话两条路发出来的同一种事件形状分叉，而没有任何一处会报错。
- [x] **回放那条生产路**：`core/session/replay.ts` 的 `subagent.report` 投影从会话事件
      上照搬 `expert`。**老日志缺它时一个字都不补**（「投影不得凭空拼接」）。
- [x] **界面接上**：`transcript-subagent.ts` 的报告分支把 `expert` 并进那一行的 `name`
      （落回旧值，不覆盖成空），随后 `agent-identity.ts` 既有的那张镜像表把标识换成给人看
      的称呼；表里没有的名字照既有兜底原样显示标识、按名字定色。**缺席时退到类别词**。
- [x] **变异检验五发**，`cp` 备份后覆盖还原、`shasum -c` 逐字节确认：1. `suite.ts` 删掉 `expert` 那一行（实时路不带）→ **红 1**（plugin-subagent）2. `replay.ts` 删掉 `expert` 那一行（回放路不带）→ **红 3**（core 1 + app 2）3. `replay.ts` 改成 `event.expert ?? 'researcher'`（老日志被补默认值）→ **红 2**
      （core 1 + app 1）4. `agent-identity.ts` 的 `processTitle` 改成 `firstNonEmpty(row.name, …)`
      （把 slug 裸抛给用户）→ **红 3**（app）5. `transcript-subagent.ts` 的**报告分支**删掉 `name: stringOf(event.expert) ?? base.name`
      （界面这条 Wire 断掉）→ **红 2**（app）
      **顺带记一条**：第 5 发第一次下手时正则打中的是 `subagent.started` 分支——两个分支那
      一行**逐字节相同**。那一发红 1（`process-card.test.tsx` 的 started 投影），说明两条
      分支各有各的用例守着，但也说明按文本做变异在这里会打偏，得按行号下手。
- [x] 受影响五个包的 `vitest run` 与根 `pnpm build` / `pnpm lint` / `pnpm typecheck` 全绿

## 10. 无人值守的审批那一档（`design.md` D9）

> 这一节此前**一行都没有**，判据与变异结果只活在 `design.md` 的散文里，与本文件
> 「每块都在 tasks 里留下变异检验记录」的形态不一致。补齐；数字是这次实跑出来的。

- [x] **落点是「不装」，不是「装一个恒回 `unavailable` 的」**：`run-driver.ts` 抽出
      `permissionSlotOf`，`submit.preapproval !== undefined` 时返回 `{}`（`permission`
      这一格空着）。理由见 D9：`applyPreapproval` 认的是 `decision === 'unavailable'`
      **且** `cause === 'no-channel'` 两条同时成立，而一个恒回 `unavailable` 的应答方
      给出的成因是 `answered`——照抄 D6 的形状在这里够不着那一档
- [x] **撤掉卡片之后屏幕上留一条 `RUN_UNATTENDED`**，形态照抄 `RUN_UNCONFINED`：逐次一条，
      不是在任务配置里说一次就算数。它是这件事在桌面端**唯一**的痕迹——审批不放行时
      工具结局是 `rejected`，而界面只把 `error` 那一档标成失败，理由躺在
      `tool.finished.error.message` 里一个字都不渲染
- [x] **四条验收判据**（`packages/topos-host/test/automation/unattended-approval.test.ts`。
      **前三条**走的是 `loop.tick` → `dispatch` → `host.submit` → `defaultDriver` 那条真路，
      不是替身；**第 4 条负控制不经 `loop.tick` / `dispatch`，直呼 `host.submit`**——
      它测的正是"没有预批准的那条路"，而定时任务那条路必然带着预批准，走不到它要的形态）：
  1. **这一轮真的收尾了**——挂着的形态就是等不到 `idle`，因此"等到了"本身即断言
     （挂住时这条以 vitest 超时变红，而不是靠一句墙钟 sleep 去猜）；
  2. **一次都没打扰任何人**——`askedIds` 是空表且相位里没有 `needs-input`；
  3. **安全结果一个字没松**——判据落在"命令到底交给沙箱没有"（按 `sessionId` 挑策略，
     把 `sandboxUsable` 那次探针排除掉），不看结果文案；
  4. **负控制**：有人在场那条路一个字不变（照旧发请求帧、照旧置为等输入、照旧不执行、
     且**不**打这条通知）。少了它，前三条在"权限闸被整块拆掉"时同样全绿
- [x] **变异一（把那道判据整个拿掉，无人值守也照装应答方）→ 红 3 条**，
      而且**形态正是那条口子本身**：三条各挂到 vitest 的 30 秒超时才红（本地实测
      30007 / 30002 / 30008 毫秒），负控制那条照旧绿。`cp` 备份 → 覆盖还原 →
      `shasum -c` 逐字节确认
- [x] ~~**变异二（照抄 D6 的形状：装一个恒回 `unavailable` 的应答方）→ 一条都没红，
      如实记。** 这不是断言不够狠，是今天这个区别在宿主这一层不可观察：`preapprovalOf`
      把 `allowedViolations` 写死成空表，两种写法的最终结局逐字节相同。要变得可观察，
      得等 `allowedViolations` 不再恒为空表——那一天正是它开始要紧的那一天。~~
      **已收（2026-09-01）· 变异被杀死了，而且不需要动任何产品行为。**
      从前那句"要等 `allowedViolations` 可配"是**错的**：那张清单恒为空的只是**定时任务
      那条路**（`dispatch.ts` 的 `preapprovalOf`），而 `host.submit` 的第 5 个形参本来就
      收 `UnattendedPreapproval`，`parseUnattendedPreapproval` 又是 core 的公开出口。
      绕开 `preapprovalOf`、直接喂一份 `allowedViolations` 非空的预批准，成因就**当场
      变成结局**：
  - **落点选 `path.outside`**（`NEVER_PREAPPROVABLE_VIOLATION_KINDS` 只有 `delete.bulk`，
    那一类配了也不放行，拿它永远看不出差别）。命令是 `rm -f <数据根>/bin/…`——
    `boundary.ts` 的 `commandViolation` 对"会动手、且触到 `.topos` 下运行时必需文件"的
    命令产出的正是 `path.outside`，而 `-f` 不匹配 `\s-r`，走不到批量删除那一支
  - **断言仍然落在"命令交给沙箱接缝没有"**，不看任何文案（两种实现的
    `approval.reason` 都写着字，只是写得不一样，而断文案是坏落点）
  - **两条一对**：放行清单配上 `path.outside` → 命令进 `confine`；同一条命令换成空表
    （也就是今天产线那一份）→ 不进。后者是控制，证明那道边界真的响了——**它当场
    抓到过一次假阳性**：命令一开始拿 `withHost` 交回来的目录名拼，而
    `runtimeCriticalReason` 是纯词法判定、macOS 临时目录是 `/private/var` 的软链，
    于是那条命令一次边界都不穿越、两条双双恒绿。根改成 `host.process.home` 后修正
  - **变异检验（本轮实跑）**：把 `permissionSlotOf` 的 `return {}` 换成
    `return { permission: async () => ({ decision: 'unavailable' as const }) }`
    → **红 1 条**，正是新加的正面那条（`expected false to be true`），
    其余 5 条照旧绿——与上面那句"其余落点分不开这两种实现"逐字吻合。
    `cp` 备份 → 覆盖还原 → `shasum -c` 逐字节确认
  - **产品行为一个字没动**：`preapprovalOf` 那张清单仍然是空的，定时任务今天放行的
    仍然是零条

## 11. 合并前收口：独立评审回报的六条

- [x] **F1（中）确认卡的提示词指着一条两个宿主都走不通的路。** 上一版末句是
      「选择「暂不执行」，**并**说明需要修改的地方」——**两端都做不到**，逐条复核过：
      命令行去掉 `allowCustom` 之后走 `choiceAnswer` 那一支，而 `render/prompt.tsx` 里
      草稿框的渲染条件是 `choices.length > 0 && !allowCustom && !multiple` → **整块不渲染**，
      用户读到"并说明"而屏幕上没有能写字的地方；桌面 `ComposerChoiceCard` 点选项的
      `onClick` 直接 `pick(choice)` **当场提交**并丢弃草稿，回车走的 `submit` 是
      `draft !== '' ? text : pick(active)` 的**二选一**。
      改成「**随后在下一条消息中说明**需要修改的地方，该内容会作为改写任务说明的依据」
      ——两端都成立，且不把用户导向一个按不出来的动作。`dispatchRefusal` 的 `reason`
      分支**照旧是活代码**（桌面「只写字、不选选项」那条路），一个字没动
- [x] **F1 的用例落点：不去断言那句话怎么写**（表现层断言，且措辞一改就红），
      改为**确认那对对照用例在**——`subagent-dispatch-confirm.test.ts` 里
      「用户直接写的那句话原样回到模型手里」（只写字 → `reason` 非空）与
      「用户不同意时一条工作项都不落」+「应答里带的是 choiceIds 时」（选了选项 →
      标签不得进正文，即 `reason` 为空）。两条各守 `reasonOfAnswer` 里 `picked`
      那道判定的一个方向，**已存在，不重复造**；补了一段注释把这层对照关系写明。
      变异（`picked` 恒为 `false`）→ **红 2 条**；（`picked` 恒为 `true`）→ **红 1 条**
      ——两个方向各打中一边，说明那道判定改不成常量
- [x] **F2（中）`tasks.md` 里那条口子既宣布已修、又留在「没修」清单上。** 划删除线 +
      标「已收」，指向第 10 节。**顺带更正它自己一处不实**：说的"**永久**挂起"不成立，
      真实形态是五分钟超时判 `rejected` / `timeout`（`settleWithin` +
      `DEFAULT_APPROVAL_TIMEOUT_MS`）。**注意这与 S2 那条不同**：`ask` 那一档没有任何
      超时包裹（`dispatchRefusal` 直接 `await ask(...)`、宿主 `parkPermission` 到底），
      S2 写的"永久卡死"逐字成立
- [x] **F2 顺带核实其余条目。** 第 7 节那条改法记录里写着"提示词末句因此改成『并说明
      需要修改的地方』，两个宿主上都成立"——**那句话正是 F1**，已改成指向第 11 节。
      「已知口子」其余各条逐条读过，**没有第二条已经不成立的**
- [x] **F3（低）`tasks.md` 缺 D9 的任务条目**：补成第 10 节，判据逐条从
      `unattended-approval.test.ts` 读出来写，变异两发当场实跑
- [x] **F4（低）两处注释停在删除前的状态**：`suite.ts` 的
      「投递方式由收件箱那一侧决定」与 `registry.ts` 的「投递方式不在这里决定」——
      `ReportDelivery` / `REPORT_DELIVERIES` / `onWake` / `ReportInboxOptions` 整个删掉
      之后，**全仓不再有"投递方式"这个概念**，两句话各自描述了一个不存在的分工。
      按 `report.ts` 文件头的口径改准（收件箱一律静默，没有第二种走法）。
      **grep 一遍的结果**：`投递方式` / `onWake` / `ReportDelivery` 剩下的命中全是
      `report.ts` 里的过去式后记（正确），外加两个仍然活着的类型
      `ReportDeliveryPort` / `ReportDeliveryResult`（与被删的那个概念同名不同物）。
      **另外揪出一处**：`protocol/member.ts` 说「子代理的形态字段决定给不给「追问」入口」
      是现在时，而那套运行干预已整个撤销——改成过去式并指向 `subagent.ts` 里
      `SUBAGENT_VIEW_MODES` 那条后记
- [x] **F5（低）第三道确认闸对齐了。** 选的是**顺手对齐**而不是「刻意不动」：
      `@topos/plugin-app-theme` 的 `consented` 从 `[换, 不换]` 改成 `[暂不更改, 更改]`
      ——顺序对齐另两道（拒绝落在 `choices[0]`，也就是桌面上"随手一个回车"的落点），
      标签一并从口语抬到企业级（`control/rules/user-facing-copy.md` 第二条），
      与 `skill_install` 那次「装 / 不装」→「暂不安装 / 安装」是同一刀。
      **动词落在「更改」上**：`consented` 同时服务 `theme_apply` 与 `theme_typography`，
      写「切换」对后者不成立。`config.ts` 里那句「与 `SKILL_INSTALL_CHOICES` 同一条规矩」
      从前是句空话（两边顺序不一样），现在真的一样了，注释一并改准。
      **判断依据如实写在 `consented` 上**：换外观确实可逆、无持久授权含义，所以对齐的
      理由不是风险量级，是**同一类闸不许留两种顺序**。
      新用例「第一个选项是不改那个」照另两道的写法，断言落在顺序上不落在标签上，
      前面先钉住"这道题真的有两个选项"（否则空表上恒真）。
      变异（换回同意在前）→ **红 1 条**；`cp` 备份 → 覆盖还原 → `shasum -c` 确认
- [x] **F6（低，既有欠账）记一笔**：`topos-cli` 那句固定墙钟 sleep 进「已知口子」。
      **本批一字未改该文件**（`git diff feat/subagent-dispatch-review...HEAD` 对它是
      空的），因此只记不修——修它是另一个任务
- [x] **`topos-app` 那族 flaky 的等待窗**：`test/setup.ts` 补
      `configure({ asyncUtilTimeout: 5_000 })`。**诊断先复核过三条**：
      `vitest.config.ts` 的 `testTimeout` 确是 `20_000`、`setup.ts` 里原先**没有**
      `configure`、`@testing-library/dom@10.4.1` 的 `dist/config.js` 里
      `asyncUtilTimeout: 1000` 是字面量——于是一条 20 秒的用例超时线保护不了一条
      1 秒的等待窗。
      **必须证明它不掩盖真失败，实测**：临时写一条永远不可能满足的 `waitFor`，
      它在 **5005 毫秒**红，红的是 `wait-for.js` 自己那条断言（栈顶是
      `Timeout.checkRealTimersCallback`），**不是** vitest 的 20 秒超时——探针跑完即删。
      改的是**等待窗**不是**断言强度**：同一条断言、同一个判据，只是允许机器慢一点。
      **唯一如实的代价**：一次本该在 1 到 5 秒之间就红的真回归会被判绿；这个包里
      没有任何一条用例断言延迟或把渲染耗时当契约，与 `testTimeout` 那次抬升同一笔账

## 已知口子

> 下面几条都核实过、不是推测。

- **一次分工派多个专家会连续求证多次。** 本期不做开关，理由见 `design.md` D5。
- ~~**`continuable` / `subagent_ask` 仍是死代码**，本 change 不碰它们的去留。~~
  **已收（2026-09-01）**：两样连同 `SubagentSpec.mode` / `delivery`、`ReportInboxOptions.onWake`、
  `appendFollowUpQuestion` 与两个错误码（`not-continuable`、`already-terminal`）整个删除。
  保留两处：工作项 `params.mode` 仍读得出来（持久数据），协议的
  `SubagentStartedEvent.mode` 一个字不动（v1 只增不减，生产者改为恒发 `one-shot`）。
  完整清单见 `openspec/changes/topos-rich-preview-and-agent-conversations/proposal.md`
  的「已处理：论证依赖的那个死代码」一节。
- **命令行上这道确认题不再收自由文本。** 这是上一条修法（去掉 `allowCustom`，让两道闸
  按法一致）**明知的代价**：用户要说"哪里不对"，得先选「暂不执行」，再在下一轮说给
  agent 听——不能在同一次作答里连拒绝带理由一起给。桌面那一侧不受影响（`ComposerChoiceCard`
  的「其他补充」输入框不读 `allowCustom`），因此 `dispatchRefusal` 的自由文本分支仍是活代码。
  要让命令行也一次给全，正确的做法是让协议区分"自由文本是值"与"自由文本是补充说明"，
  那是一次独立的次版本增补，不该夹在这条修复里。
- **只读守卫只覆盖 overlay 子树。** 今天 `footer={null}`、`title` 是纯文本，所以 overlay
  就是弹窗的全部内容；将来有人把回写控件放进 Modal 的 `footer` 或自定义 `title`，这条用例
  不会红。扩到整个 `.ant-modal-content` 要为 antd 自己那个不带 `aria-expanded` 的关闭按钮
  开例外——那等于把断言绑在 antd 的内部类名上。
- **断线续传时只收到报告帧的那一行，也不摆摘要行。** 它没有 `workTitle`，而它的 `preview`
  其实是裸结论、本来摆得出来——这里分辨不了两者（`summary` 两种来路），宁可少摆一行。
  上面那条"收起的历史卡片摘要行是包裹说明"已修（见第 3 节），留下的是这一格。
- **`topos replay` 打的是报告全文，其中包含日志里那个子代理标识。** 那是**日志里真有的字**
  （当初进模型上下文的那一段），命令行这一路要的正是逐字重现，`translateEvent` 自己不往里
  加标识。真要把它也去掉，同样得等 `subagent.report` 把结论与包裹分开落盘。
- **`topos replay` 上 `failed` 与 `interrupted` 在有正文时仍然分不出来。** 上一条已经
  在 `topos run` 上补齐（`subagent.status` 那一支带着终态与原因），但**回放那条路没有
  这条事件**：`session/replay.ts` 的投影只产 `subagent.report`，日志里那条会话事件
  一开始就不含状态变更。要在历史里也分得开，得让 `subagent.status` 也落盘，那是一次
  独立的会话日志格式决定。
- **交互式 REPL 里这条报告会被压成一行并按列宽截断。** `render/notice.tsx` 把换行压成空格
  （`replace(/\s+/gu, ' ')`）、再交给 `wrap="truncate"`，而瞬时区只留 `NOTICE_LIMIT = 3` 条。
  **这不是回归**：改动之前 `topos run` 对 `subagent.report` 一个字都不打；`notice.tsx` 自己
  写着"全文不会丢，`topos replay` 拿得到"，设计上自洽。记下来是因为同一条事件在命令行两种
  模式下形态差得很远——非交互模式打的是完整多行报告，交互模式打的是被截断的一行。
- **历史卡片上仍然没有任务说明。**（原来那条"历史卡片上没有专家名"已收，见第 9 节。）
  日志里唯一记着它的地方是那张 `subagent_start` 工具卡的入参，会话事件
  `SubagentReportEvent` 上没有这个字段。D8 因此照旧成立——工具卡不让位，而它正是屏幕上
  唯一说得出"派去干什么"的地方。要收掉它，得让 `subagent.report` 这条**会话事件**也落下
  任务说明，那是一次独立的日志格式决定。
- ~~**D9 那个「不装 vs 装一个恒回 `unavailable` 的」在宿主这一层没有用例守着。** 变异实测
  存活：`preapprovalOf` 把 `allowedViolations` 写死成空表，两种写法的最终结局逐字节相同。
  它要变得可观察的那一天，正是它开始要紧的那一天——哪天任务文档真的能配
  `allowedViolations`，这条得同时补一条宿主级用例。~~
  **已收（2026-09-01）**：那句"要等 `allowedViolations` 可配"是错的——恒为空表的只是
  定时任务那条路，而 `host.submit` 的第 5 个形参本来就收这份预批准。绕开 `preapprovalOf`
  喂一份非空的（`path.outside`），成因当场变成结局；变异**红 1 条**，落点是"命令进没进
  `confine`"，**产品行为一个字没动**。详见第 10 节。
- **命令行两处真·固定墙钟 sleep。** `topos-cli/test/commands/tui.test.tsx` 的
  `const settle = () => new Promise((resolve) => setTimeout(resolve, 40))`（整包跑时红过
  一次、单跑绿），以及 `test/render/status-bar.test.tsx` 里那句同形的「拨完时钟睡 40 毫秒
  再断言」。`CLAUDE.md` 明令「固定墙钟 sleep 不算等待」，两处都该改成轮询到条件成立。
  **本批一字未改这两个文件**（`git diff feat/subagent-dispatch-review...HEAD` 对
  `tui.test.tsx` 是空的），所以只记不修：那是一次独立的任务，夹进这条收口里只会让
  这次改动的边界说不清楚。
- **确认卡的题干没跟着扫——四处，`skill_install` 与桌面外观各两处。** 本批抬的一律是
  那几道闸的**选项标签**，题干一个字没碰（`git diff feat/subagent-dispatch-review...HEAD`
  对下面三个文件的题干都是空的）。记全，别让下一个人以为那几屏已经整屏过了一遍：
  - `packages/topos-plugin-skill/src/install-tool.ts`：第二人称写的是「只在**你**认得
    这个来源……」（`control/rules/user-facing-copy.md` 裁决一：一律用「您」）；一句口语
    「装进来的指令它会**照着干**」（禁令二）；以及题干起手的
    「**`agent` 想**从 … 安装技能」——混进英文内部标识，与禁令一同类
  - `packages/topos-plugin-app-theme/src/tools.ts` 与 `typography.ts` 的两句题干
    （「**`agent` 想**改这个客户端的外观／排版：…。同意之后界面会当场**变样**。」）：
    同一个英文内部标识，外加「变样」是口语——**而本批抬那两道闸的选项标签，依据正是
    禁令二**。同一条理由对题干只会更成立：用户读到的第一行就是它。
    两个文件都要改，`typography.ts` 的三处注释里还照抄着这句话

### 这几轮顺带看见、同样没修的

> **这一节现在是空的**——底下那条已收，见第 10 节。留着这个标题是因为下一轮很可能
> 又会看见点什么；一并删掉的话，下一个人会以为本 change 从来没有过这个栏目。

- ~~**无人值守下的 `permission` 通道仍然会永久挂起。** S2 那道闸只管 `ask`；边界拦截走的是
  `AgentConfig.permission`，它在 `run-driver.ts` 里照旧 `parkPermission`，而定时任务那份
  预批准的 `allowedViolations` 恒为空表——任何一次边界穿越都会走到那条 park 上，死法与 S2
  一字不差。**没有并进这一轮**：`ask` 那一档"问不到人就当没有通道"有明确的降级语义，
  而审批那一档的降级是"拒绝还是放行"，那是一次真正的安全裁决，不该顺手做掉。~~
  **已收（2026-09-01）**，落地为 `design.md` 的 **D9**，任务条目见第 10 节。
  **顺带更正原文里一处事实错误**：说的"**永久**挂起"不成立。闸门的 `ask` 由
  `settleWithin` 包着，两个组合根都没设过 `approvalTimeoutMs`，于是走
  `DEFAULT_APPROVAL_TIMEOUT_MS`（五分钟）→ 判 `rejected` / `timeout`。真实形态是
  **"每次边界穿越挂五分钟然后判拒绝"**，不是死锁。这不影响那条口子成立——五分钟之后
  的结局与"压根没人可问"一样是不执行，但**理由是编的**，而 `applyPreapproval` 认的
  `no-channel` 成因因此在产线上一次都产生不出来。
