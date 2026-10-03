/**
 * 版本协商。
 *
 * 版本拆成主、次两级，两者的语义完全不同：
 *   - **主版本是兼容单元**。不同即拒绝，且**绝不解析其载荷**——未知主版本的载荷形状
 *     按定义就是未知的，对它做校验是在猜；崩溃或静默丢弃则更糟，前者让一端挂掉，
 *     后者让两端都以为对方在装死。
 *   - **次版本只表达"多了些什么"**。不同一律接受，接收方忽略自己不认识的部分即可。
 *     没有这层语义，两端就无从约定"此处出现未知是合法的"，也就不会有插件生态。
 *
 * 线上表示：主版本走 `v`（必填整数），次版本走 `vMinor`（可选非负整数，缺省即 0）。
 * 选两个标量、而不是嵌套对象 `{major, minor}` 或 `"1.3"` 字符串，理由有三：
 *   1. 无需解析，也就没有"解析失败"这一整类错误；校验就是两次 `Number.isInteger`。
 *   2. 帧是逐增量流式发的，每帧多一层对象或多一次字符串解析都要乘以帧数。
 *   3. 缺省即 0，于是只认识 `v` 的老发送端发出的帧恰好就是 `x.0`——前向兼容不需要额外规定。
 */
import type { EventFrame } from './frames.js';

/** 主版本：兼容性的唯一单元。线上字段 `v`。 */
export const PROTOCOL_MAJOR_VERSION = 1;

/**
 * 次版本：只声明本端可能多发些什么，从不决定收不收。线上字段 `vMinor`，缺省 0。
 *
 * 变更史（只增不减；每一条都必须是「老端忽略即可」的增补，否则该动主版本）：
 *  - **1**：`BoundaryViolation` 增加 `enforcedBy`（`'policy' | 'kernel'`），
 *    用来区分「我们判定的越界」与「内核事实上拦下的越界」（topos-sandbox design D13）。
 *    老端不发也不认这个字段，忽略它得到的仍是本版之前的完整语义。
 *  - **2**：`RunStatus` 增加 `truncated`（输出被长度上限截断，topos-agent-loop design D9）。
 *    之所以只是次版本：老端判「成功」的依据是**等于 `ok`**，遇到未知状态一律落在
 *    非成功一侧，于是它对这个新值的处置天然是安全的——既不会把半截答案当完成，
 *    也不必认识它。反过来若判据是「不等于 error」，这就得是一次主版本变更。
 *  - **3**：第一个真实消费者（命令行 TUI）暴露出的三条增补，一并计入本次次版本：
 *      1. 新增 `message.end`——文本段的**显式**结束信号。此前结束点只能从
 *         「消息标识变了」反推，而标识是可选的；推断出来的结束点撑不起
 *         「已完成的内容必须冻结进静态区」这条架构级纪律。
 *      2. 新增 `tool.progress`——工具执行中的自由文本增量。此前只有起止两个点，
 *         一条跑几分钟的命令在界面上是一整段纯静默。
 *      3. `RunStartedEvent` 增加 `runId`。帧头本就有它，冗余一份是为了让视图层
 *         不必跨层去取帧头。
 *    三条都是「老端忽略即可」：前两条是**新的事件类型**，老端经 `$unknown` 逃生舱
 *    接住并降级呈现；第三条是**已知类型上的新字段**，老端按"未知字段一律忽略"处置。
 *    没有任何一条要求老端改变既有判定，因此不动主版本。
 *  - **4**：`ToolFinishedEvent` 增加 `name`（工具名）。理由与该事件此前已经重复携带
 *    `kind` 的理由**一字不差**：断线续传后接入的消费者可能从未见过对应的
 *    `tool.started`。既然为此重复了类别，同一理由对名称同样成立——缺了它，
 *    续传后的界面只能显示一个无意义的调用标识。
 *    同样只是次版本：这是**已知类型上的新字段**，老端按"未知字段一律忽略"处置；
 *    新端收到不含该字段的老帧时，解码器也不替它补齐（那会破坏「已知事件对象
 *    原样转发」），消费者把它当作可能缺省的值即可。没有任何一端需要改变既有判定。
 *  - **5**：`RunStatus` 增加 `unknown_stop`（端点回了一个本端不认识的终止原因）。
 *    此前这条路上的运行会被判成错误——**一次已经答完的调用整轮失败**，而实测兼容端点
 *    确实会回 `insufficient_system_resource` 这类值。猜成 `ok` 更糟（把截断伪装成完成），
 *    因此只能是一个独立终态，端点原样回的字符串另经 `notice` 与会话日志留痕。
 *    只是次版本的理由与 `truncated` 那条**一字不差**：判「成功」的依据是等于 `ok`，
 *    老端遇到未知状态一律落在非成功一侧，处置天然安全。
 *  - **6**：交付面的两个事件——`artifact.published` 与 `artifact.superseded`
 *    （`topos-artifacts` design D8）。两条都是**新的事件类型**，老端经 `$unknown`
 *    逃生舱接住并降级：前者退回"看不到产物卡片"，后者退回"两个版本并列显示"——
 *    而后者恰恰就是取代关系没被声明时本来的形态，不是一种新的错误状态。
 *    没有任何一端需要改变既有判定，因此不动主版本。
 *
 *    **事件里没有下载地址，只有不透明定位符**：授权属于宿主，协议不该假设存在 HTTP。
 *    这一条不是次版本的理由，而是这次增补自身的形状约束，机检见
 *    `test/protocol/artifact-events.test.ts`。
 *  - **7**：`context.pressure`——**发起请求之前**估算出用量已经临近上下文上限
 *    （`topos-context` 的「上下文临近上限时提醒」）。它与 `model/overflow.ts` 那条
 *    事后按错误措辞识别「已经撞墙」的路径互不替代：事后那条已经赔了一次往返，
 *    而事前这条是宿主唯一还来得及压缩或问用户的时机。
 *    载荷同时带估算值、上限与触发的阈值——只报"快满了"而不给数，宿主没法决定
 *    是自动压缩还是等确认。
 *    只是次版本：这是**新的事件类型**，老端经 `$unknown` 逃生舱接住，降级成
 *    一行通用提示或干脆不显示，等于回到增补之前「没有提醒」的状态——
 *    没有任何一端需要改变既有判定。
 *  - **8**：工作项的两个事件——`work.delta`（增量同步）与 `work.focus`（当前推进到哪一项），
 *    形状见 `work.ts`（`topos-work-tree` tasks §6）。
 *
 *    **同步是增量的**：一棵树几十上百项而一步通常只动一项，全量重发是一笔按步数计、
 *    随规模线性放大的固定开销。增量帧自己**不带任何序号**——顺序、去重与"错过了哪几帧"
 *    全部落在既有的 `seq` 与 `resume{fromSeq}` 上；补不回差量（`gap`）时服务端发一帧
 *    置了 `reset` 的增量当基线即可对齐，基线因此不是第三种机制，只是本帧的退化形态。
 *    **焦点单独成帧**，因为它与树结构的变化频率差着数量级：捆在一起等于每次移动焦点
 *    都要发一帧空的结构增量。
 *
 *    只是次版本：两条都是**新的事件类型**，老端经 `$unknown` 逃生舱接住并降级——
 *    工作树不显示，退回增补之前「界面上没有这棵树」的状态。没有任何一端需要改变既有判定。
 *  - **9**：子代理的三个事件——`subagent.started` / `subagent.status` / `subagent.report`，
 *    形状见 `subagent.ts`（`topos-subagent` tasks §4）。
 *
 *    **三类而不是一类**：合成一个「子代理事件」再靠字段缺省区分阶段，界面就得先猜
 *    这一帧说的是哪件事——而 JSON 里"没写"与"被清空"是同一种形态，猜错的代价是
 *    把一份结论渲染成一次启动。**层级在帧里**（每帧带 `parentId`，缺省即根子代理），
 *    否则每个消费者都要从到达顺序或标识去反推同一份关系；而**帧里没有第二份「深度」**，
 *    因为深度是父子链的导出量，两者同时上线就多出一种"对不上"且无人有权裁决的状态。
 *    **中间过程一条都不上线**：子代理的全部意义是上下文防火墙，把它内部的消息与工具
 *    事件搬进同一条帧流等于在传输层拆墙——帧数随其步数线性膨胀，而并发两个子代理时
 *    「同一通道至多一个未结束文本段」这条约定当场破掉。
 *
 *    只是次版本：三条都是**新的事件类型**，老端经 `$unknown` 逃生舱接住并降级——
 *    子代理这一层不显示，退回增补之前的状态。没有任何一端需要改变既有判定。
 *
 *    **后记**：`SubagentStartedEvent.mode` 的另一个取值 `continuable` 此后没有生产者了
 *    ——运行时那一侧的形态整个撤销，唯一的发送方恒发 `one-shot`。**字段、闭集与本条
 *    说明都不动**：协议只增不减，且盘上已经存在带 `continuable` 的历史帧。理由与
 *    `collaborationMessageId` 那条后记一字不差，收回要抬主版本。
 *  - **10**：`WorkItemView` 增加 `waivers`——这一项身上生效过的豁免，形状见 `work.ts`
 *    （`topos-work-tree` tasks §9.10）。
 *
 *    豁免是一次**解除硬约束的具名决定**（`waive` 因此单独成一种操作，而不是给
 *    `update` 加一个补丁字段）。它的四条纪律里，前三条——封闭枚举、理由必填、
 *    不改写原字段——落在运行时，**「必须对用户可见」这条只能落在协议上**：
 *    只落盘不呈现等于没留痕。又因为豁免不改写原字段、而必经标记本身从不上线，
 *    这份记录是**线上唯一**能说明"这里有过一次解除硬约束的决定"的东西；`constraint`
 *    与 `reason` 因此都带：缺前者留痕退化成一个感叹号，缺后者用户没有第二条通道
 *    能问出为什么。
 *
 *    只是次版本：这是**已知类型上的新字段**，次版本 8 及之后的老端按"未知字段一律
 *    忽略"处置，退回"看不到豁免痕迹"的旧观感；更老的、连 `work.delta` 都不认识的
 *    那一端经 `$unknown` 逃生舱原样接住。解码器**没有因此多出任何一条校验**——
 *    加了，"次版本不同则接受"当场作废。没有任何一端需要改变既有判定。
 *  - **11**：新增 `tool.pending`——模型**正在生成**某次工具调用的入参，工具尚未执行
 *    （形状见 `events.ts`）。
 *
 *    补它是因为一段实测出来的静默：一次响应的绝大部分 token 可能全花在工具入参上
 *    （让 agent 写一个单文件 HTML，它用了 9 分 55 秒生成 `Write` 的 `content`），
 *    而那段时间里协议**一个事件都不发**——没有 `text_delta`（它不是在说话）、
 *    没有 `tool.started`（那要等整个响应流完）、`assistant.message` 更要等响应结束
 *    才落盘。于是「模型正在写一个大文件」与「端点挂了」在界面上长得一模一样，
 *    而这两件事的处置完全相反。
 *
 *    只是次版本：这是**新的事件类型**，老端经 `$unknown` 逃生舱原样接住，退回那段
 *    静默——降级方向安全。解码器没有因此多出任何一条校验。没有任何一端需要改变
 *    既有判定。
 *  - **12**：团队成员的三个事件——`member.started` / `member.status` / `member.report`，
 *    形状见 `member.ts`（`topos-team-runtime` tasks §11）。
 *
 *    补它是因为成员**跑起来了却在界面上不存在**：成员是一个以 `role: 'member'` 身份
 *    起来的 agent，有自己的会话日志，父运行的帧流里此前一个字都不提它——用户看到的
 *    只是一条工作项自己变了颜色，「谁在干、干什么、回来没有」一个都答不上。
 *
 *    **三类而不是一类**，理由与次版本 9 一字不差：合成一类只能靠字段缺省区分阶段，
 *    而"没写"与"被清空"在 JSON 里是同一种形态。**定位靠「成员名 + 工作项标识」
 *    而不是不透明标识加父子链**：成员是配置里的具名条目，它跑起来的唯一理由是某一项
 *    工作被指派给了它，这两个字段本身就是这次执行的键；再加一个执行体标识只会多出
 *    一种"对不上"且无人有权裁决的状态。**中间过程一条都不上线**——次版本 9 那条裁决
 *    在这一侧照样成立，且更硬：成员天生并发（团长在标了 `parallelChildren` 的父项下
 *    同时派活），「同一通道任一时刻至多一个未结束文本段」当场破掉；而成员的中间过程
 *    本就不在父会话的日志里，把它搬上父运行的帧流还会反过来证伪「模型可见即已记录」。
 *
 *    只是次版本：三条都是**新的事件类型**，老端经 `$unknown` 逃生舱接住并降级——
 *    成员这一层不显示，退回增补之前「只看到工作项变色」的状态。解码器没有因此多出
 *    任何一条校验，没有任何一端需要改变既有判定。
 *
 *  - **13**：`run.finished` 增补 `interruptedBy`——**一次中止是谁掐的**。
 *
 *    没有它的时候，中止在线上只剩一个状态词，而能掐一次运行的至少有三样：用户按了
 *    停止、会话被归档、宿主收场（sidecar 重启时客户端自动重连重生，用户根本看不到
 *    进程换过）。**三者同形**，而界面对 `interrupted` 是完全静默的（那一档刻意不留痕，
 *    理由是"用户知道自己停了什么"）——于是后两种在屏幕上就成了"上一轮对话莫名结束"，
 *    那是用户的实测原话。真实日志里有 5 个轮次以 `stopped，1 步` 收场且没有助手消息，
 *    而从日志里分辨不出它们走的是哪条路。
 *
 *    **中止方不给原因时字段缺席**，不编一个：编出来的会被当成事实，而"不知道是谁掐的"
 *    本身就该如实说出口。
 *
 *    只是次版本：新增的是一个**可选字段**，老端读不到它就退回增补之前的状态
 *    （一次中止只有状态词）。解码器没有多出任何校验，没有任何一端要改既有判定。
 *
 *  - **14**：三处，都是为了**让已经发生过的事实留在盘上**（`topos-observability`）。
 *
 *    1. 新增会话事件 `run.settled`——一次运行怎么收的场、烧了多少。`Usage` 此前只活在
 *       `run.finished` 这条 agent 事件里（跑完就散），会话日志里一个字都没有，宿主也
 *       不留存。于是「这个月花了多少」「那次为什么停」全都答不出来，而 `run.model` 的
 *       注释早就写着「账单与质量差异全在这上面」——它只记了质量那一半。
 *    2. `subagent.report` 增补 `expert`——专家名此前只在 `subagent.started` 那条 agent
 *       事件里，落盘的报告只剩一个随机 `subagentId`。
 *    3. `tool.result` 增补 `code`（`ToolErrorCode`）——`isError` 只说得出"错了"，
 *       而 `never-ran`（整轮终止）与 `ran-and-failed`（读着 stderr 接着干）的下一步
 *       完全相反。实测现场：日志里躺着「进程未能启动：spawn /usr/bin/env ENOENT」，
 *       真正的分类 `launch-failed` 一个字都没有，要查只能 grep 中文句子。
 *
 *    **`run.settled` 是记账事件**，由 `MODEL_VISIBLE` 登记表自动排除，投影规则一行都
 *    没改——模型永远看不到自己烧了多少 token。为什么不借 `session.notice` 承载（轮次
 *    留痕立过一条相反的裁决），逐条论证在 `session/types.ts` 的 `RunSettledEvent` 上。
 *
 *    只是次版本：一个新事件类型（老端经 `$unknown` 逃生舱原样接住）加两个可选字段
 *    （老端读不到就退回增补之前的状态）。解码器没有多出任何校验，没有任何一端要改
 *    既有判定。**历史数据补不回来**——落地之前的 token 与失败码永久缺失，消费者必须
 *    显式标出起算日，而不是把缺失当成 0。
 *
 *  - **15**：新增会话事件 `member.wakeup`——团队成员落终态之后，**把团长叫醒**的那条
 *    通知（`topos-team-lifecycle`）。
 *
 *    为什么非有一个新事件不可：运行的收场条件从「模型不再说话」改成「模型不再说话
 *    **且**这次派出去的人都回来了」，落地手段是既有的 `claim` 接缝。而 `claim` 交出来
 *    的东西**按定义就是模型可见输入**——`loop/turn.ts` 的 `prepare` 无条件把它追加进
 *    会话日志，随后投影进模型请求。也就是说这条唤醒**没有办法只当进程内信号**：交空表
 *    等于让循环当场退出（`runTurns` 的判据就是"认领为空"），那是被否掉的"成员完全
 *    后台化"方案。既然它必然进模型请求，「模型可见即已记录」就要求它有自己的会话事件。
 *
 *    **为什么不骑在既有类型上**，三条各自独立：`user.message` 会让一条运行时通知在
 *    转录里冒充用户说的话（按 `role === 'user'` 分块的界面会据此另起一块）；
 *    `work.injected` 的幂等指纹取自"最近一条仍然可见的正文"，混进去会顶替它、
 *    让下一步的工作项视图白白重发一遍（`subagent.report` 为同一条理由也开了自己的事件）；
 *    `subagent.report` 是另一种执行体，把两者合并正是本 change 明写的 non-goal。
 *
 *    **正文全文写在事件里**（`text` 字段），投影只做搬运——design §7 的「投影不得凭空
 *    拼接」在这里是硬约束：包裹说明（"去黑板按 topic=… 取"）若在投影时拼上去，
 *    它就是一段模型可见却未被记录的内容。
 *
 *    **它是通知不是结论**：正文只说"哪条工作项进了什么终态、去哪儿取"，成员的结论仍然
 *    只在黑板上（`topos-team-runtime` D5：结论不走父子直连通道）。因此它与
 *    `member.status` / `member.report` 那两条 agent 事件**不重复**——那两条是在途的帧，
 *    跑完就散，从来不进任何一条会话日志。
 *
 *    只是次版本：一个新的会话事件类型，老端的处置全部是既有的降级路径——
 *    投影按 `MODEL_VISIBLE` 登记表查表，老端查不到就整条跳过（少看一条通知）；
 *    现场重放落进 `entryOf` 的 `default` 分支，变成一条 `other` 条目而不是崩溃。
 *    解码器没有多出任何校验，没有任何一端要改既有判定。
 *
 *  - **16**：新增会话事件 `extension`——**能力块自带事件的信封**
 *    （`topos-pluggable-core` D1/D4）。载荷 `{ extType, payload }`，core 一个字段都不解释。
 *
 *    为什么非有它不可：本 change 要让「加一种能力」不再改 core 的骨架文件，而能力块
 *    要往会话日志里写自己的事实（记忆注入、工作项视图、成员唤醒外置之后都是），
 *    就得有一个 `SessionEvent` 接得住的形状。**这是最后一次为"新增一种会话事件"
 *    抬次版本**——此后能力块的事件全部走这一个信封，`SessionEvent` 的联合不再变。
 *    次版本此前为单个能力块抬过 6 次，止住那件事正是本 change 的目的。
 *
 *    **为什么是信封而不是把 `type` 放成 `string`**：`SessionEvent` 是判别联合，多一支
 *    `type: string` 会让全仓每一处 `event.type === '…'` 的收窄当场失效——那不是把类型
 *    开放，是把类型面拆掉。信封只加一支字面量判别支，收窄一处不受影响。形态与本文件
 *    管辖的 `$unknown` 逃生舱刻意一致：**线上不认识的事件**与**日志里不认识的事件**
 *    是同一件事的两侧。
 *
 *    **它本身没有投影规则，也不该有**。它是模型可见还是记账事实，取决于有没有能力块
 *    为它的 `extType` 登记过投影器（`session/model-visible.ts`）。没登记就整条跳过——
 *    与老端遇到未知事件类型的处置**逐字相同**，这正是它能只算次版本的理由。
 *    「投影不得凭空拼接」一个字没松：投影器交出的是纯数据，包裹文本必须写在事件的
 *    `payload` 里，D3 的判据 `fabricatedStrings` 逐字比对（转出给扩展包自查）。
 *
 *    **代价，如实写死**：core 不解释 `payload` = core 也**无法机检**扩展事件的
 *    「模型可见即已记录」。那条纪律在能力块那一侧。现场导出同理——CLI 的脱敏表
 *    给 `payload` 登记的是 `payload` 规则（整体降级成一段脱敏文本），它过得了文本层
 *    那道黑名单，过不了结构层那道白名单。
 *
 *    只是次版本：老端的处置全部是既有降级路径——投影查不到规则整条跳过、现场重放落进
 *    `default` 分支、脱敏表查不到键整条不导出。解码器没有多出任何校验。
 *    协议帧那一侧**一个字都没加**：扩展的 agent 事件用 `<pluginId>.<name>` 走的是
 *    `codec.ts` 早就有的 `$unknown`，那不是新机制。
 *
 *  - **17**：`WorkItemView` 增加 `dependsOn`——**按设计要等哪几项全部 `done`**，
 *    形状见 `work.ts`（`topos-team-activity` 一期）。
 *
 *    补它是因为线上此前**声明不出依赖**：唯一能表达"我在等谁"的是 `blocked`
 *    （`awaiting-dependency` + 一个 `ref`），而那是**运行时事实**不是声明——它只能带一个
 *    标识（一项等两个前置是常态），且运行时禁止非 `blocked` 的项携带受阻原因，
 *    于是受阻一解除那句话当场蒸发。结果是界面画不出依赖关系：一条已经开工或已经完成的
 *    项，说不出它当初等的是谁。
 *
 *    **两个字段各答一句话，不合并**：`dependsOn` 是建项时写下、此后不随状态变化的声明；
 *    `blocked` 仍是"此刻卡在谁身上"，由前者与各前置的状态导出。合成一个就得在
 *    "声明"与"现状"里挑一个丢掉——而那正是这次增补要消掉的缺口。
 *    **顺序有意义**（第一个未 `done` 的就是此刻卡着的那个），因此它是列表不是集合。
 *
 *    **上线的是标识，不是前置的状态**：那些项的状态早已随同一棵树的增量帧到过对端，
 *    冗余一份就多出一种"对不上"且无人有权裁决的状态（与焦点帧只带标识同一条理由）。
 *
 *    只是次版本：这是**已知类型上的新字段**，次版本 8 及之后的老端按"未知字段一律忽略"
 *    处置，退回"看不到依赖关系"的旧观感；更老的、连 `work.delta` 都不认识的那一端经
 *    `$unknown` 逃生舱原样接住。解码器**没有因此多出任何一条校验**——悬空标识、
 *    依赖成环、跨作用域方向全部是运行时不变量的活，搬到解码器上就等于让"次版本不同
 *    则接受"作废。没有任何一端需要改变既有判定。
 *
 *    **增量比较那一侧不是可选项**：`work-sync.ts` 的 `sameWorkItemView` 是逐字段比较，
 *    不把新字段加进去的表现不是报错，而是**只有依赖变化的项被判成"没变"、帧根本不发**，
 *    界面永远收不到这次变更。机检见 `test/protocol/work-depends.test.ts` 与
 *    `test/protocol/work-events.test.ts` 的字段覆盖面自检。
 *
 *    **同一次增补还动了一处闭集**：`WORK_VIEW_WAIVED_CONSTRAINTS` 增加
 *    `awaiting-dependency`——「这一项作为前置不再挡着后继了」。它与 `dependsOn` 是同一次
 *    裁决的两半，因此记在同一个次版本下：判据取 `done`（前置与必经项一样，说的是「必须
 *    完成」不是「必须收尾」，见 `plugin-work` 的 `depends.ts`）的**代价**，就是一条永久
 *    `failed` 的前置会把整条依赖链钉死，而出路只能是一次显式豁免。不上线这一档，运行时
 *    那次决定在界面上**看不见**——而「豁免必须对用户可见」正是这条机制赖以成立的四条
 *    纪律之一，只落盘不呈现等于没留痕（次版本 10 的原话）。
 *
 *    它同样只是次版本：**已知类型上的新取值**，不是新字段也不是新帧类型。那份闭集
 *    **从来不是拒帧的依据**（解码器对 `constraint` 不做任何校验，见
 *    `test/protocol/work-waiver.test.ts`），因此老端收到它照样解得开，最坏的观感是
 *    那一行显示不出这是哪一条豁免。
 *
 *  - **18**：`InputRequest` 增补 `url`、`multiple` 与 `allowCustom`，`InputReply` 增补
 *    `choiceIds`，用于 MCP URL elicitation、多选表单，以及带“省略”等辅助动作的自由输入。
 *    全部是已知载荷上的可选字段，旧端忽略即可；新端收到旧载荷时继续按单选或自由文本处理。
 *
 *  - **19**：模型历史投影新增命名 `slot` 形态（`topos.memory.context`）。同名槽的
 *    新快照替换旧快照，空内容清除该槽；事件仍走 16 已提供的 `extension` 信封。
 *    同一次记忆交互补齐了扩展呈现的两个可选提示：`initiallyExpanded` 允许生产者要求
 *    正文初始收起，`prose` 文本格式用于普通可选正文，不套 Markdown 或终端外观。
 *    记忆快照的记录引用同时携带当轮采用的正文，界面无需解析模型注入包裹即可回放。
 *    这些都是已知载荷上的增量字段或取值；旧端不认识记忆快照的 `extType` 时整条跳过，
 *    帧协议的既有事件与解码规则均未改变。
 *
 *    **另有一项不由帧协议版本保护的本地日志语义变更**：旧 `memory.injected` 不再投影进
 *    模型历史。本次记忆功能按产品裁决直接替换旧实现，不提供旧会话逐字重建兼容；因此
 *    升级前日志重放出的模型历史可能少于当时真实请求。这个破坏性取舍必须在记忆 change
 *    中显式披露，不能用“次版本增补”掩盖；它没有改变线上帧的解析规则，故不借此改动
 *    `PROTOCOL_MAJOR_VERSION`。
 *
 *  - **20**：`HostToolViolation` 增补脱敏 `address`，`PermissionReply` 增补
 *    `approvalScope: 'workspace'`。前者让审批界面说明外部工具实际访问的位置，后者让
 *    宿主区分单次放行与当前工作区持续授权；两者都是已知载荷上的可选字段，旧端忽略即可。
 *
 *  - **22**：`ArtifactPreviewView` 增补 `resource`，承载转换提供方写回 BlobStore 后得到的
 *    不透明定位符与媒体类型。它让 Office 等原始字节无法直接渲染的产物按需转换为 PDF，
 *    同时不把本地路径或下载地址塞进协议。旧端忽略该字段后仍按原媒体类型降级；新端收到
 *    旧载荷时仍可读取原始产物，因此只抬次版本。`UserMessageEvent` 同时增补可选的
 *    `collaborationMessageId`，用于把安全边界处落下的用户干预与持久协作消息关联起来；
 *    旧端忽略该字段仍可按普通用户消息重放。
 *    **后记**：`collaborationMessageId` 的生产者（运行干预与多 Agent 消息账本）此后
 *    整个撤销，撤销的论证见
 *    `openspec/changes/topos-rich-preview-and-agent-conversations` 的「撤销」一节。
 *    **字段与本条说明都不动**：协议只增不减，且盘上已经存在带它的日志。这条后记是
 *    为了让下一个读到"没人写它"的人知道那是裁决而不是遗漏——收回它要抬主版本。
 *
 *  - **23**：`WorkItemView` 增补 `assigneeRef`——执行者的**实例身份**（今天只有团队成员
 *    在写），与已有的 `assignee`（执行者**分类**）是两句话。少了它，同一个团里每一条
 *    成员项的线上形状完全相同，界面画不出名册、画不出每位在做什么
 *    （`topos-team-orchestration` D1/D2）。
 *    **它不推翻「执行者的参数不上线」那条裁决**：上线的是一个身份字符串，作业的命令行、
 *    子代理的入参照旧留在运行时——由执行者信封自己声明哪一部分是身份。
 *    旧端按"未知字段一律忽略"处置，得到的仍是本版之前的完整语义；新端收到不带这一栏的
 *    载荷时按"这一支没有实例身份"处置，与作业、`self` 今天的形态逐字相同。因此只抬次版本。
 *
 *  - **24**：`SubagentReportEvent`（**线上那个**，`protocol/subagent.ts`）增补可选的
 *    `expert`——**这一份报告是哪位专家交的**。
 *
 *    **本条原本写作 23**：它与 `WorkItemView.assigneeRef` 在两条分支上并行开发，双方各自
 *    抬到 23，合并时撞号。先落地的那条保留 23，本条顺延到 24——版本号是单调计数器，
 *    不是谁改的谁占。
 *
 *    补它是为了消掉一条明写过的代价：三个 `subagent.*` 都是 agent 事件、跑完就散，
 *    落进会话日志的只有一条同名的 `subagent.report`（`session/types.ts`，次版本 14 给
 *    **它**补过 `expert`）。重开应用看昨天那条对话时，屏幕上那一行子代理是从这条日志
 *    投影出来的（`core/session/replay.ts`），而线上契约里没有专家名这一格，投影就搬不出
 *    名字——一条历史里派过两位专家时，两张卡只能靠报告正文区分，而那段正文常常是一句
 *    包裹说明加结论。`topos-subagent-dispatch-review` 的 D7 当初把这条记成已知代价并
 *    明说"要消掉它就得给 `subagent.report` 增补 `expert`，那是一次独立的次版本变更"；
 *    本条就是那次变更。
 *
 *    **它没有推翻「标签不在每帧重复」那条**（次版本 9 的原话）。那条讲的是断线续传：
 *    在那条路上缺了专家名只退化成显示一个标识，至今成立。这次的推动力是**回放**——
 *    日志里根本没有 `subagent.started`，报告帧是唯一的载体，不开这一格就没有第二条路。
 *
 *    **可选，且缺席就是缺席。** 两种来路都可能没有它：本版之前落盘的老日志没有这个
 *    字段，而派子代理时本来也可以不点专家。消费者与投影层**都不许替它编一个默认值**
 *    ——编出来的会被用户读成事实；正确的降级是退到类别词，那是界面既有的路
 *    （`agent-identity.ts` 的 `processTitle`）。这一条与 design §7 的「投影不得凭空
 *    拼接」是同一句话的两侧，机检见 `test/session/replay.test.ts`。
 *
 *    只是次版本：这是**已知类型上的新可选字段**，老端按"未知字段一律忽略"处置，退回
 *    增补之前「历史卡片上没有名字」的旧观感；更老的、连 `subagent.*` 都不认识的那一端
 *    经 `$unknown` 逃生舱原样接住。解码器**没有因此多出任何一条校验**——专家名是不透明
 *    字符串（次版本 9 立的，取值集合归专家模块所有），加校验等于让"次版本不同则接受"
 *    作废。新端收到不带这个字段的老帧时也不替它补齐。没有任何一端需要改变既有判定。
 *
 *  - **25**：`UserMessageEvent` 增补可选 `inputId`，让宿主能从会话日志判断一条外部输入
 *    是否已经记录。连接器在进程崩溃后据此避免重复提交同一条微信消息；普通用户输入不带
 *    这一栏。老端忽略可选字段后仍得到完整正文，新端读取老日志时也不会补造标识，因此
 *    只抬次版本。
 */
// v1.26：输入请求可携带不含凭据的外部服务配置需求。
/**
 * - **27**：审批请求新增精确命令、路径变化和未知工具副作用三类原因，并携带宿主生成的
 *   结构化授权候选；审批回复只回传候选编号。`approvalScope: 'workspace'` 继续作为旧客户端
 *   兼容入口。工具结果可选携带审批编号，以连接执行结果、会话摘要与中央安全审计。
 */
/** 28：命令审批可选携带冻结的完整原文，保留原始风险原因；旧端忽略新增字段。 */
/** 29：新增有界命令通配匹配器和可选多规则命中编号；旧精确候选与应答字段保持兼容。 */
/** 30：`member.started` 可选携带实际执行环境；旧端忽略，新端对旧事件不推断。 */
/**
 * - **31**：新增 `member.progress`——成员还在跑时报一句"此刻在做什么"。只发给界面，
 *   不进团长上下文也不进黑板；老端经逃生舱忽略，回到只有一条运行光带的旧形态。
 */
/**
 * - **32**：审批候选新增 `tool` 匹配器——「这个工具在这个沙箱模式下不再逐条询问」。
 *   只对 `command` 与 `exact-call` 两类目标生效、绑沙箱模式；会话级随任务消失，
 *   持久到工作区要先开高风险长期授权。
 *   旧端不认识这个 kind：它只会少一个候选，既有候选一字未动。
 */
/**
 * - **33**：`run.settled` 与 `run.finished` 可选携带 `peakInputTokens`——本次运行里单次
 *   请求的最大输入量。
 *   `usage.inputTokens` 是全部步数的总和，此前被上下文插件当成"一次请求吃下了多少"去
 *   证伪配置的窗口，一次二十步的工具循环就能把一个正确的窗口判成"填小了"，并顺手关掉
 *   提醒与自动压缩。老端忽略这个字段；新端读老日志时**不拿总和补它**。
 */
/**
 * - **34**：会话事件可选携带 `durationMs`；新会话组合根同时为缺少 `at` 的新增事实
 *   补写发生时刻。模型请求、工具调用与审批等待记录真实端到端耗时；旧日志缺字段时
 *   新端不按相邻事件推算。老端忽略新增字段，既有事件判定不变。
 */
/** 35：输入请求的配置界面改为插件 + surface + 不透明载荷，删除 core 的 MCP 领域类型。 */
export const PROTOCOL_MINOR_VERSION = 35;

/** 协议版本即主版本——兼容与否只由主版本决定，次版本不参与。 */
export const PROTOCOL_VERSION = PROTOCOL_MAJOR_VERSION;

/** 本端能解析的全部**主版本**，升序。 */
export const SUPPORTED_PROTOCOL_VERSIONS: readonly number[] = [PROTOCOL_MAJOR_VERSION];

export const VERSION_MISMATCH_CODE = 'PROTOCOL_VERSION_UNSUPPORTED';

/** 对端主版本相对本端的位置。`unknown` 表示版本字段缺失或根本不是整数。 */
export const VERSION_RELATIONS = ['newer', 'older', 'unknown'] as const;
export type VersionRelation = (typeof VERSION_RELATIONS)[number];

export interface ProtocolVersion {
  readonly major: number;
  readonly minor: number;
}

export interface VersionMismatch {
  readonly code: typeof VERSION_MISMATCH_CODE;
  /** 收到的主版本；非整数或缺失时为 null。 */
  readonly received: number | null;
  /** 收到的次版本；不可识别时为 0——次版本永远不构成拒绝理由。 */
  readonly receivedMinor: number;
  /** 本端支持的主版本集合。 */
  readonly supported: readonly number[];
  readonly relation: VersionRelation;
  /** 供人阅读的说明，包含收到的版本与本端支持的版本。 */
  readonly message: string;
}

export type VersionCheck =
  | { readonly ok: true; readonly version: ProtocolVersion }
  | { readonly ok: false; readonly mismatch: VersionMismatch };

/** 主版本是否在本端支持范围内。 */
export function isSupportedVersion(value: unknown): value is number {
  return typeof value === 'number' && SUPPORTED_PROTOCOL_VERSIONS.includes(value);
}

/**
 * 读次版本。缺失、非整数、负数一律按 0 处理，而**不判错**：
 * 次版本是建议性的，为一个建议字段丢掉整帧，恰恰是本协议要防的那种脆弱。
 */
export function readMinorVersion(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : 0;
}

function relationOf(received: number | null): VersionRelation {
  if (received === null) {
    return 'unknown';
  }
  const highest = Math.max(...SUPPORTED_PROTOCOL_VERSIONS);
  const lowest = Math.min(...SUPPORTED_PROTOCOL_VERSIONS);
  if (received > highest) {
    return 'newer';
  }
  if (received < lowest) {
    return 'older';
  }
  return 'unknown';
}

function describe(received: number | null): string {
  const supported = SUPPORTED_PROTOCOL_VERSIONS.join(', ');
  const tail = `本端支持的主版本：[${supported}]（次版本不同不影响兼容）。`;
  if (received === null) {
    return `协议主版本缺失或非法（期望整数），${tail}`;
  }
  return `协议主版本 ${received} 不受支持，${tail}`;
}

/**
 * 校验一对来路不明的版本字段。永不抛异常。
 *
 * 只有主版本能否决；次版本无论高低都不影响 `ok`。
 */
export function checkVersion(rawMajor: unknown, rawMinor?: unknown): VersionCheck {
  const minor = readMinorVersion(rawMinor);
  if (isSupportedVersion(rawMajor)) {
    return { ok: true, version: { major: rawMajor, minor } };
  }
  const received = typeof rawMajor === 'number' && Number.isInteger(rawMajor) ? rawMajor : null;
  return {
    ok: false,
    mismatch: {
      code: VERSION_MISMATCH_CODE,
      received,
      receivedMinor: minor,
      supported: SUPPORTED_PROTOCOL_VERSIONS,
      relation: relationOf(received),
      message: describe(received),
    },
  };
}

/**
 * 组装帧头的版本字段。次版本为 0 时**不写出** `vMinor`：缺省即 0，
 * 少一个字段就是每帧少几个字节，而流式协议里帧数以千计。
 */
export function versionFields(version?: ProtocolVersion): { v: number; vMinor?: number } {
  const major = version?.major ?? PROTOCOL_MAJOR_VERSION;
  const minor = version?.minor ?? PROTOCOL_MINOR_VERSION;
  return minor === 0 ? { v: major } : { v: major, vMinor: minor };
}

export interface VersionMismatchFrameInput {
  readonly runId: string;
  readonly seq: number;
  readonly ts: number;
  readonly mismatch: VersionMismatch;
}

/**
 * 把版本不匹配变成一个可发回对端的错误帧。
 * 用**本端**版本发送——对方若也不认识，至少能看到一个结构完整的拒绝。
 */
export function versionMismatchFrame(input: VersionMismatchFrameInput): EventFrame {
  return {
    ...versionFields(),
    runId: input.runId,
    seq: input.seq,
    ts: input.ts,
    kind: 'event',
    event: {
      type: 'error',
      error: {
        code: input.mismatch.code,
        message: input.mismatch.message,
        retryable: false,
      },
    },
  };
}
