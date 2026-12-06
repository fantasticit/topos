import type { Presentation } from '../../../../shared/lib/presentation.js';
import type { ApprovalCandidate, AgentRequest, FailureOrigin } from '@topos/core/protocol';

export type GuiRowKind =
  | 'text'
  | 'think'
  | 'tool'
  /**
   * 一份文件：插件经通用 `files` 文件块（U14）交出来的那一份。由所在那一轮的文件区画，
   * 不单独成行。平台不认识它从哪来——只有 owner、owner 给的不透明标识与名称。
   */
  | 'file'
  /**
   * **本端不认识的东西自己说的那张卡**（`transcript-foreign.ts`）。
   *
   * 与 `unknown` 分开：那一档是"我认不出，只能摆一行提示"，这一档是"我认不出，
   * 但它自带一份呈现描述，照着画就是了"。并成一类的话，渲染层就再也说不出这一行
   * 是该画卡还是该画提示。
   */
  | 'view'
  | 'unknown'
  | 'request'
  | 'notice';

export type GuiRowRole = 'user' | 'assistant';

export interface GuiRow {
  /** 另一位发言者的名字（插件帧的 `speech`）；缺席即本产品自己的 agent。 */
  readonly speaker?: string;
  /** 发言者的产品种子（取品牌图标，认不出落通用图标）。 */
  readonly speakerProduct?: string | undefined;
  /** 这一段挂在谁名下。 */
  readonly speakerLabel?: string | undefined;
  /** 这一段在哪个目录里做的。 */
  readonly speakerWhere?: string | undefined;
  readonly id: string;
  readonly kind: GuiRowKind;
  readonly callId?: string | undefined;
  readonly frozen: boolean;
  readonly preview?: string | undefined;
  readonly text?: string | undefined;
  readonly seq: number;
  readonly role?: GuiRowRole | undefined;
  /** 用户那一句是运行中插进这一轮的（U08），气泡上带「插话」标签。 */
  readonly delivery?: 'steer' | undefined;
  /**
   * 这一行**什么时候发生的**（Unix 毫秒）。
   *
   * 用户轮次取宿主构造 `QueuedInput` 时的 `at`：它是提交时刻，排队等待不会改写。
   * 助手收场行取实时 `run.finished` 帧头的 `ts`；历史轮次则由
   * `run.settled.at` 经可观测回放补回。
   *
   * **不许拿帧头的 `ts` 顶替。** 历史会话是宿主现投影出来的（`history-replay.ts`
   * 现编一份日志本），那批帧的 `ts` 是**此刻**；照抄它，昨天的对话会集体盖上今天的
   * 时刻戳。回放只认事件自带的 `at`，缺席就不摆。
   */
  readonly at?: number | undefined;
  /**
   * 这次运行的**墙钟耗时**（毫秒），取自 `run.finished` 的 `usage.wallMs`。
   *
   * 口径是**整次运行**：`loop/run.ts` 从 `run.started` 计到收场，**含工具执行时间**，
   * 不是模型请求那一段。两者在一次带十个工具调用的运行里能差几十倍，而用户等的正是
   * 前者——他要知道的是"我等了多久"，不是"模型算了多久"。
   *
   * **回放那一帧不认**：`core/session/replay.ts` 收尾时写死 `wallMs: 0`，那是投影
   * 自己的收场、不是当初那次运行的。照抄它，每一段历史回答下面都会写「0 毫秒」。
   */
  readonly durationMs?: number | undefined;
  /** 运行收场的原始结局；耗时本身不能证明成功。 */
  readonly runStatus?: string | undefined;
  /** 协议 error 事件标记；工具失败和普通 notice 不代表整轮失败。 */
  readonly runError?: boolean | undefined;
  readonly status?: string | undefined;
  readonly name?: string | undefined;
  readonly originalRequest?: AgentRequest | undefined;
  readonly requestType?: 'permission' | 'input' | 'unknown' | undefined;
  readonly violationKind?: string | undefined;
  readonly violationScope?: string | undefined;
  readonly accessAddress?: string | undefined;
  readonly enforcedBy?: 'policy' | 'kernel' | undefined;
  readonly toolName?: string | undefined;
  readonly choiceIds?: readonly string[] | undefined;
  /** 用户答出来的那句话。**只有答完的请求行才有**，未决的行没有结论可写。 */
  readonly answerValue?: string | undefined;
  readonly approvalScope?: 'call' | 'session' | 'workspace' | undefined;
  readonly approvalCandidates?: readonly Pick<ApprovalCandidate, 'id' | 'scope'>[] | undefined;
  /**
   * 详情该不该当 markdown 解析。
   *
   * 同是工具行，「接收入参 12 KB」是**我们自己拼的一行状态**，模型写的正文才是
   * markdown。差别在行里说清楚，渲染层就不必去猜某段文字长得像不像正文。
   *
   * 终端输出（Bash / Grep / Glob）也走 plain：它不是 markdown，丢进渲染器会
   * 把 URL 渲成按钮、把状态码粘在芯片后面。
   */
  readonly detailKind?: 'markdown' | 'plain' | undefined;
  /**
   * 这次调用**对什么下手**，一行。来自 `tool.started` 的 `input`。
   *
   * 与 `preview` 分开：`preview` 是输出的累加器，而摘要在第一帧就定了、此后不变。
   * 混在一起的后果是输出一到就把「派的哪个专家」冲掉。
   */
  readonly summary?: string | undefined;
  /** 入参正文（JSON）。没有输出的工具靠它才有得可展开。 */
  readonly argsText?: string | undefined;
  /** 入参顶层短字符串的有界副本：回执晚到时按摘要规格重算用（`tool-input.ts`）。 */
  readonly subjectInput?: Readonly<Record<string, string>> | undefined;
  readonly parentId?: string | undefined;
  readonly locator?: string | undefined;
  /**
   * **非正常收尾的原因**：一句给人读的话。
   *
   * 与 `status` 分开、也与 `preview` 分开：`status` 回答"它怎么收的尾"（闭集，程序据此
   * 分支），这一句回答"为什么"（开集，只有人读得懂），而 `preview` 是它得出了什么——
   * 失败时那一栏按定义是空的。没有它，一张写着「失败」的卡上没有任何一个字说得出原因，
   * 用户与模型都据此做不了下一步（协议里那个字段存在的理由一字不差就是这一条）。
   *
   * **缺席与空串是两件事。** 帧里没写这个键 = 上游没说；写了但是空串 = 上游明确
   * 无可奉告。合成一类之后，"原因被谁悄悄丢了"这个问题在整条链上再也没有一处答得出，
   * 而它正是这次要修的毛病本身。因此投影按 `typeof event.reason === 'string'` 判，
   * 不按真值判；没有就**不写这个键**。
   */
  readonly reason?: string | undefined;
  /**
   * 文件有多大（文件块里那一份的 `bytes`）。
   *
   * 与 `argBytes` 分开：那个是"入参正在传输"的一行状态，这个是一件已经落库的东西的
   * 大小。混用会让「接收入参 8.2 KB」和「这份文件 8.2 KB」变成同一个字段。
   */
  readonly bytes?: number | undefined;
  /**
   * 这一行的 `preview` **省掉了多少个字符**。
   *
   * 工具输出在行上是有上限的（`OUTPUT_LIMIT`）——一次 `npm test` 的全量输出进转录等于
   * 把整份日志搬进内存。但**截断必须说得出来**：从前它是一刀砍在第 200 个字符上、
   * 一个字都不交代，屏幕上于是出现「…(file state is current in your context」这种断在
   * 半句话里的东西，用户实测原话是「内容被截断了，导致看起来不对」。
   *
   * 没截就**不写这个键**：`0` 与"没截"在界面上是两件事，合成一类之后那一行注解会
   * 挂在每一条完整输出下面。
   */
  readonly previewOmitted?: number | undefined;
  readonly focused?: boolean | undefined;
  /**
   * 这一行**属于哪一轮**（帧头的 `runId`），建行那一刻定死。
   *
   * 它不上屏，只回答一个问题：新到的一行该插在哪儿。上一轮派出去的成员比团长活得久，
   * 它的帧到得比下一轮还晚——没有这个字段就只能追加到末尾，而 `groupTurns` 按位置
   * 分块，那几行于是落进新的那一块。**归属由帧自己说了算**，不由"此刻是哪一轮"说了算。
   */
  readonly runId?: string | undefined;
  /**
   * 这一行代表的是**还有多少份文件没画出来**，而不是一份文件。
   *
   * 一轮的文件列表有上限（`transcript-files.ts`）；超出的那些收进这一行，
   * 点它去文件页。**只有折叠行有这一格**——它同时是"这一行不是文件"的判据。
   */
  readonly overflow?: number | undefined;
  /**
   * 这份文件**顶替了同一 owner 的哪一份**（文件块里那一份的 `replaces`）。
   *
   * 有值即"这是一次修改"，没有即"这是新出现的一份"。同时是内嵌预览取「改前」那一版
   * 的钥匙——它是 owner 给的不透明标识，不是路径，界面凭它取旧内容。
   */
  readonly supersedes?: string | undefined;
  /**
   * 文件行上 owner 给的那个不透明标识（文件块里的 `id`）。行标识另带 owner，
   * 取内容、打开预览用的是这一格。
   */
  readonly fileId?: string | undefined;
  /**
   * 这件事**谁在干**：执行者的不透明分类（过渡期成员行从条目树上取）。
   *
   * 它必须一路带到界面：少了它，一条正在后台跑的作业和一条 agent 自己顺手记下的
   * 清单项在屏幕上长得一模一样——用户没有任何办法看出"有东西在背后跑着"。
   */
  readonly assignee?: string | undefined;
  /**
   * 模型**正在生成的入参**有多少字节（`tool.pending`）。
   *
   * 单开一个字段，是因为它是**一行状态，不是正文**。此前它被写进 `preview`，
   * 而 `preview` 同时是后续真实输出的累加器——于是没有输出的工具从头到尾显示
   * 「接收入参 0 B」，有输出的则把真输出粘在占位后面
   * （实测：`接收入参 0 B/Users/zhaoxu/.bashrc: line 8: …`）。
   *
   * **只在真的有字节时才有值**：入参一次给全的工具，`bytes` 恒为 0，
   * 那行字连信息量都没有。
   */
  readonly argBytes?: number | undefined;
  /** 只有入参生成帧，还没有任何执行证据。 */
  readonly toolInputOnly?: boolean | undefined;
  /**
   * 这一条提示**连着重复了几次**。只有渲染层合并出来的行才有。
   *
   * 投影层不合并：它记的是事实，"发生过三次"和"发生过一次"是两回事。合并是
   * 呈现上的决定（三个几乎一样的大黄块会把正文挤没），因此值也只活在呈现层。
   */
  readonly repeats?: number | undefined;
  /**
   * 模型失败的结构化事实（协议 14/15：类别、尝试次数、出处）。失败块据它给出
   * 「发生了什么 · 为什么 · 下一步」；缺席即老端或非模型失败，按未归类呈现。
   */
  readonly failure?: RunFailureFacts | undefined;
  /**
   * 这一行**自己说它该长什么样**（`presentation.ts`）。
   *
   * 只有本端不认识的事件才有：它们没有 app 侧的专用组件可走，而通用渲染器需要的
   * 全部输入都在这一份描述里。**它是数据不是代码**——里面没有回调、没有 URL、
   * 没有原始 HTML，图标与色调都已经在读取那一步降级到闭集里了。
   */
  readonly view?: Presentation | undefined;
  /** 工具所有者随事件封存的展示数据；渲染时按 UI 闭集校验与降级。 */
  readonly uiPresentation?: unknown;
  /** 工具行：回执里的 owner（插件标识）。只用于「同 owner 才可吸收」的判定（G2 / U6）。 */
  readonly toolOwner?: string | undefined;
  /** 命名空间卡片行：平台从事件类型解析出的 owner（插件标识），插件自报不算。 */
  readonly pluginOwner?: string | undefined;
  /** 命名空间卡片行：描述符的键（键控替换与活动面板导航锚点都按 (owner, key) 生成）。 */
  readonly viewKey?: string | undefined;
  /**
   * 命名空间卡片行的**到达次序**（本会话内单调递增）。帧序号按运行各自计数、跨运行不可比，
   * 「该插件最新一张卡」这类判据（焦点只认最新那张）只能按它比。
   */
  readonly viewArrival?: number | undefined;
  /** 命名空间卡片行：它替哪一次工具调用说话（同一轮、同 owner 才生效）。 */
  readonly absorbs?: { readonly callId: string; readonly runId: string | undefined } | undefined;
  /**
   * 命名空间卡片行：实时卡实例（design §23.22）。由 owner 的 `transcript-card` 槽界面画，界面不可用时
   * 按 `view` 画通用卡。只在带键的实时帧上出现。
   */
  readonly viewInstance?:
    | { readonly surface: string; readonly group?: string | undefined; readonly payload: unknown }
    | undefined;
}

export interface TranscriptState {
  readonly rows: readonly GuiRow[];
  readonly lastSeq: number;
  /**
   * 收过的帧，键是 `运行标识#序号`（`seenKeyOf`）。
   *
   * **一帧一格，按运行分开，从不整体清空。** 序号由服务端按运行计数（每次运行从头
   * 数），所以裸序号不足以标识一帧；而此前的做法是"换了运行就把整个集合清空"，那在
   * 迟到帧面前直接判错：上一轮的帧在下一轮中途到达，集合被清空一次，此后这一轮
   * 续传重发的帧全部放行——同一段回答在屏幕上被拼出两遍（实测：`好` → `好好`）。
   */
  readonly seen: ReadonlySet<string>;
}

/**
 * 收这一帧时还需要知道的事。
 *
 * `replay` 是**宿主说的**（`AgentEnvelope.replay`），界面自己判不出来：一条刚建好的
 * 会话与一条早就结束的会话，相位都是 `idle`。它今天只影响耗时——回放那一帧的
 * `wallMs` 是投影现编的 0，认了就等于给每一段历史回答写上「0 毫秒」。
 */
export interface FrameContext {
  readonly replay?: boolean;
  /** 发送端为这帧记下的时刻；回放帧不能把它当原事实时刻。 */
  readonly frameAt?: number;
  /** 这一帧属于一整批里的哪一次折叠（见 `FoldBatch`）。单帧投递不带它。 */
  readonly batch?: FoldBatch;
}

/**
 * **一整批帧在一次 reducer 调用里折完时，那一份去重集合。**
 *
 * 逐帧折叠要保持不可变，于是每帧都得把 `seen` 整份抄一遍——一批 N 帧就是 O(N²)，
 * 打开一条长会话时实测 17700 帧折 976ms。批内第一帧抄一次，此后就在**这一次调用
 * 自己造出来的**那份上原地追加：批外的任何一份状态都碰不到它，严格模式下 reducer
 * 被重复调用时，每一次也各有各的一份。
 *
 * 由调用方在一批开始时新建一个空的交进来，一批用一个，不许跨批复用。
 */
export interface FoldBatch {
  seen?: Set<string>;
}

/** 一次模型失败带来的结构化事实；只收界面要用的三样。 */
export interface RunFailureFacts {
  readonly category?: string | undefined;
  readonly attempts?: number | undefined;
  readonly origin?: FailureOrigin | undefined;
}

export type TranscriptBlock =
  | { readonly kind: 'user'; readonly row: GuiRow }
  | { readonly kind: 'assistant'; readonly rows: readonly GuiRow[] };
