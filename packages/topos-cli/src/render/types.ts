/**
 * 渲染层的词汇表。
 *
 * **本文件刻意不认识协议。** 帧 → 视图事件的翻译在 `src/view/translate.ts`，
 * 这条界线由 ESLint 强制（见本包 `.eslintrc.cjs`）。理由不是洁癖：
 * 一旦渲染组件里出现 `event.type === 'tool.finished'` 这样的判断，
 * 「换掉渲染库不影响协议消费路径」就不再成立——协议的形状会顺着组件树长满全包。
 *
 * 于是这里出现的是**呈现意图**（"一条工具行"、"一段文本"、"一次收尾"），
 * 而不是协议事实。两者恰好很像，但它们的变更理由不同：协议因兼容性而变，
 * 呈现因人怎么读而变。
 */

/** 文本通道。正式回答与思考过程分开呈现，思考默认折叠。 */
export const VIEW_CHANNELS = ['answer', 'reasoning'] as const;
export type ViewChannel = (typeof VIEW_CHANNELS)[number];

/** 一次工具调用的结局。 */
export const TOOL_OUTCOMES = ['ok', 'error', 'rejected', 'cancelled'] as const;
export type ToolOutcome = (typeof TOOL_OUTCOMES)[number];

/** 工具的粗类别，决定图标与危险度提示。`other` 兜住渲染层不认识的类别。 */
export const TOOL_CATEGORIES = ['read', 'write', 'exec', 'search', 'ask', 'other'] as const;
export type ToolCategory = (typeof TOOL_CATEGORIES)[number];

/**
 * 运行结局。
 *
 * `max-turns` 与 `truncated` **不是 `ok`**，这条在呈现层同样成立：
 * 一次轮数耗尽的运行看起来和正常结束几乎一样，若渲染成同一个样子，
 * 人也会像脚本一样把"没做完"读成"做完了"。
 */
export const RUN_OUTCOMES = [
  'ok',
  'error',
  'interrupted',
  'max-turns',
  'truncated',
  /** 对端报了一个本端不认识的结局（次版本增补）。降级呈现，不崩、也不冒充成功。 */
  'unknown',
] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];

export const NOTE_LEVELS = ['info', 'warn', 'error'] as const;
export type NoteLevel = (typeof NOTE_LEVELS)[number];

// ── 应答通道的词汇表（tasks 第 4 节） ──────────────────────────────────────

/**
 * 用户在一次审批上**能按出来**的三种结局。
 *
 * 「不可用」不在这里，且这不是遗漏：它描述的是"根本没有人可问"，
 * 是环境的属性而不是用户的选择。把它混进可选项，非交互模式就会看起来像
 * 有人按了某个键——而那正是四态设计要防的事。
 */
export const APPROVAL_CHOICES = ['allow', 'reject', 'cancel'] as const;
export type ApprovalChoice =
  (typeof APPROVAL_CHOICES)[number] | 'allow-session' | 'allow-workspace' | 'deny-workspace';

/**
 * 一次应答的最终结局。**`unavailable` 与 `rejected` 必须各占一格。**
 *
 * 合并两者，无人值守环境就永远表现得像被人否决，调用方也就无从选择
 * "降级执行"或"挂起等人"。这条在呈现层同样成立：两者的符号、措辞都不同。
 */
export const PROMPT_OUTCOMES = [
  'allowed',
  'rejected',
  'cancelled',
  'answered',
  'unavailable',
] as const;
export type PromptOutcome = (typeof PROMPT_OUTCOMES)[number];

/**
 * 边界穿越的类别。与协议的枚举一一对应，但**这里是呈现层自己的词汇**——
 * `other` 兜住本端不认识的类别（次版本增补），降级呈现而不是丢掉整次审批。
 */
export const BOUNDARY_KINDS = [
  'command-exact',
  'path-changed',
  'tool-side-effect',
  'tool-unknown-side-effect',
  'path-outside',
  'network-egress',
  'delete-bulk',
  'host-tool',
  'quota',
  'other',
] as const;
export type BoundaryKind = (typeof BOUNDARY_KINDS)[number];

/**
 * 边界事实的呈现投影。
 *
 * `subject` / `detail` 是**值**（路径、主机名、数量），不是句子：协议明说界面
 * 无需解析自由文本即可渲染，把它压成一句话就等于把结构又拆回去了。
 */
export interface BoundaryView {
  readonly kind: BoundaryKind;
  /** 主对象：路径 / 主机 / 工具名 / 资源名。 */
  readonly subject: string;
  /** 次要事实：工作区根 / 端口 / 条数 / 限额。 */
  readonly detail: string | undefined;
  readonly access: 'read' | 'write' | undefined;
  /** 谁做出的判定。`kernel` = 系统事实上拦下了，`policy` = 我们的规则推断越界。 */
  readonly enforcedBy: 'policy' | 'kernel' | undefined;
}

export interface ApprovalPromptView {
  readonly command?: string | undefined;
  readonly kind: 'approval';
  readonly boundary: BoundaryView;
  readonly toolName: string | undefined;
  readonly callId: string | undefined;
  readonly approvalMode?: 'standard' | 'strict' | 'autonomous' | undefined;
  readonly approvalModeSource?: 'user-default' | 'workspace-override' | undefined;
  readonly target?: string | undefined;
  readonly candidates?: readonly ApprovalCandidateView[] | undefined;
}

export interface ApprovalCandidateView {
  readonly target?: string | undefined;
  readonly scope?: 'call' | 'session' | 'workspace' | undefined;
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly decision: 'allowed-once' | 'rejected';
  readonly choice: ApprovalChoice;
}

export interface InputChoiceView {
  readonly id: string;
  readonly label: string;
}

export interface InputPromptView {
  readonly kind: 'input';
  readonly question: string;
  /** 需要用户在外部完成操作的地址；终端只展示，不自动打开。 */
  readonly url?: string | undefined;
  /** 空数组即自由输入题。 */
  readonly choices: readonly InputChoiceView[];
  /** 有选项时仍接受自由值。 */
  readonly allowCustom: boolean;
  /** 允许一次提交多个选项。 */
  readonly multiple: boolean;
  readonly multiline: boolean;
  readonly defaultValue: string | undefined;
}

export type PromptBody = ApprovalPromptView | InputPromptView;

/** 一次待应答的请求。`id` 是应答帧回指的依据，呈现层原样带回。 */
export interface PromptView {
  readonly id: string;
  readonly body: PromptBody;
}

/** 用户按出来的答案。呈现层的产物，协议映射在 `src/view/requests.ts`。 */
export type PromptAnswer =
  | {
      readonly kind: 'approval';
      readonly choice: ApprovalChoice;
      readonly candidateId?: string | undefined;
    }
  | {
      readonly kind: 'input';
      readonly outcome: 'answered' | 'cancelled';
      readonly value: string | undefined;
      readonly choiceId: string | undefined;
      readonly choiceIds?: readonly string[] | undefined;
    };

/** 运行收尾时的数字摘要。渲染层只管排版，不解释这些数字的来历。 */
export interface RunSummary {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly turns: number;
  readonly wallMs: number;
  /**
   * **最近一次**运行里单次请求的最大输入量（`run.finished.peakInputTokens`）。
   *
   * 其余各项是累加的账，这一项不是：跨轮次合并时取新的那个，不求和。上下文占了窗口
   * 多少，问的是"最近一次请求装了多少"，而不是"这场对话一共烧了多少"——拿后者去除
   * 窗口，工具循环跑几步比例就过百。
   */
  readonly peakInputTokens?: number;
}

// ── 视图事件：渲染层唯一的输入 ────────────────────────────────────────────

export interface RunStartedView {
  readonly kind: 'run-started';
  /**
   * 运行标识。**可能缺省**：增补之前版本发出的开始事件不带它，
   * 而解码器刻意不从帧头补齐（那会破坏"已知事件原样转发"）。
   */
  readonly runId: string | undefined;
  readonly sessionId: string | undefined;
}

/**
 * 一段文本增量。
 *
 * `segmentId` 只是**归档线索**，不是冻结依据——冻结依据是 `text-end`。
 * 它可以缺省（协议里 `messageId` 是可选的），缺省时段仍然由通道唯一定位。
 */
export interface TextView {
  readonly kind: 'text';
  readonly channel: ViewChannel;
  readonly segmentId: string | undefined;
  readonly text: string;
}

/**
 * 一段文本**显式结束**。
 *
 * 定位靠 `channel`：协议约定同一通道任一时刻至多有一个未结束的段，
 * 因此标识缺省时仍能唯一定位。`segmentId` 给了就顺带核对，给不出也不影响判定。
 */
export interface TextEndView {
  readonly kind: 'text-end';
  readonly channel: ViewChannel;
  readonly segmentId: string | undefined;
}

export interface ToolStartedView {
  readonly kind: 'tool-started';
  readonly runId?: string | undefined;
  readonly callId: string;
  readonly name: string;
  readonly category: ToolCategory;
  /** 一行以内的入参摘要。渲染层不解析它，只截断。 */
  readonly detail: string | undefined;
  /** 已记录的入参原样（不透明）：只交给回执里的 `subjectOf`，渲染层自己不读。 */
  readonly subjectInput?: unknown;
}

/**
 * 工具执行中的进度增量。
 *
 * 落在结束之后的进度**直接丢弃**：那一行早已冻结进静态区，往回改它就等于
 * 承认静态区还会变，纪律①当场作废。
 */
export interface ToolProgressView {
  readonly kind: 'tool-progress';
  readonly runId?: string | undefined;
  readonly callId: string;
  readonly text: string;
}

export interface ToolFinishedView {
  readonly kind: 'tool-finished';
  readonly runId?: string | undefined;
  readonly callId: string;
  /**
   * 工具名。**可能缺省**——协议把它定成必填是给新发送端的要求，
   * 而增补之前版本发出的帧里没有它，解码器刻意不替它补齐。
   *
   * 有了这个字段，"续传后才接进来的界面只剩一串调用标识"这件事才有解：
   * 此前收尾行的名字只能靠自己按 `callId` 记住开始事件，而没见过开始事件就无从记起。
   */
  readonly name: string | undefined;
  readonly category: ToolCategory;
  readonly outcome: ToolOutcome;
  readonly durationMs: number | undefined;
  readonly detail: string | undefined;
}

export interface ToolPresentationView {
  readonly kind: 'tool-presentation';
  /** 实时帧带真实运行标识；持久重放缺席时沿用当前 replay run。 */
  readonly runId?: string | undefined;
  readonly callId: string;
  readonly identity: {
    readonly title: string;
    readonly tone: string;
    readonly icon: string;
  };
  /**
   * owner 声明了摘要规格时，由翻译层绑好的纯函数：入参 → 一行摘要。
   * 有它就只听它（算不出即无摘要），不再用通用摘要。
   */
  readonly subjectOf?: ((input: unknown) => string | undefined) | undefined;
}

/**
 * 一件产物已产出。
 *
 * **它是一件已经发生的事**，因此进静态区、不参与重绘——与工具行的收尾同一档。
 *
 * `category` 是**不透明字符串**而不是枚举：粗分类的取值集合归产物模块所有，
 * 呈现层照抄一份，两边迟早漂移；更要紧的是，对端将来多一档新分类时，
 * 枚举会让这一行渲染成空白，而字符串只是显示一个我们没见过的词——后者才是降级。
 */
export interface ArtifactPublishedView {
  readonly kind: 'artifact-published';
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly bytes: number;
  readonly labels: readonly string[];
  /** 预览提供方给的摘录。**可缺失**：没有提供方是正常形态，不是缺陷。 */
  readonly excerpt: string | undefined;
}

/**
 * 一件产物被另一件取代。
 *
 * **只有两个标识**，与协议一字不差：两端的元数据早已各自随产出事件到过，
 * 界面要的只是"这条链往前走了一环"。
 */
export interface ArtifactSupersededView {
  readonly kind: 'artifact-superseded';
  readonly id: string;
  readonly by: string;
}

export interface NoteView {
  readonly kind: 'note';
  readonly level: NoteLevel;
  readonly text: string;
  readonly code: string | undefined;
}

export interface RunFinishedView {
  readonly kind: 'run-finished';
  /** 普通实时运行的精确归属；历史版本或 replay 全局收场可以缺省。 */
  readonly runId?: string | undefined;
  readonly outcome: RunOutcome;
  readonly summary: RunSummary;
  readonly detail: string | undefined;
  /**
   * 结构化错误码。**退出码映射靠它**，不靠匹配错误文案——
   * 「沙箱不可用」有专属退出码，而它与一般运行错误的区别只在这个码上。
   */
  readonly code: string | undefined;
}

const REPLAY_RUN_FINISHES = new WeakSet<RunFinishedView>();

/** 标记 replay 自己追加的全局收场；对象身份不可由会话日志字段伪造。 */
export function markReplayRunFinished(event: RunFinishedView): RunFinishedView {
  REPLAY_RUN_FINISHES.add(event);
  return event;
}

export function isReplayRunFinished(event: RunFinishedView): boolean {
  return REPLAY_RUN_FINISHES.has(event);
}

/** 一次请求进入待应答状态。**它不是一行输出**，而是一块要用户处置的活跃面板。 */
export interface PromptOpenedView {
  readonly kind: 'prompt-opened';
  readonly prompt: PromptView;
}

/** 一次请求有了结局。此后它冻结进静态区，不再参与重绘。 */
export interface PromptClosedView {
  readonly kind: 'prompt-closed';
  readonly id: string;
  readonly outcome: PromptOutcome;
  /** 答了什么（自由输入的正文 / 选中的选项标签）。仅供回看。 */
  readonly detail: string | undefined;
}

export type ViewEvent =
  | RunStartedView
  | TextView
  | TextEndView
  | ToolStartedView
  | ToolProgressView
  | ToolFinishedView
  | ToolPresentationView
  | ArtifactPublishedView
  | ArtifactSupersededView
  | NoteView
  | RunFinishedView
  | PromptOpenedView
  | PromptClosedView;

// ── 视图状态：静态区 + 活跃区 ──────────────────────────────────────────────

/** 已冻结的一条内容。**渲染一次后永不再变**，因此可以进 ink 的静态区。 */
export interface FrozenText {
  readonly kind: 'text';
  readonly channel: ViewChannel;
  readonly text: string;
}

export interface FrozenTool {
  readonly kind: 'tool';
  readonly runId?: string | undefined;
  readonly callId: string;
  readonly name: string;
  readonly category: ToolCategory;
  readonly outcome: ToolOutcome;
  readonly durationMs: number | undefined;
  readonly detail: string | undefined;
  /** 这次调用一共吐了多少行输出。**折叠时"隐藏 N 行"的唯一来源**。 */
  readonly outputLines: number;
  /** 留下的最近若干行（有界）。展开看到的就是它，全文在会话日志里。 */
  readonly outputRecent: readonly string[];
}

/**
 * 一轮对话的两端：用户说的那句话，与这一轮的收尾。
 *
 * **它们是持续会话形态下静态区的骨架**：一轮结束后，这一轮的全部内容——包括
 * 收尾摘要——整体进静态区，活跃区回到空。没有这两条，运行摘要会一直赖在活跃区，
 * 第二轮开始时它要么被覆盖（此前那一轮的结局就此消失），要么与新内容并存。
 */
export interface FrozenTurn {
  readonly kind: 'turn';
  /** `prompt` = 用户那一句；`outcome` = 这一轮的收尾。 */
  readonly role: 'prompt' | 'outcome';
  /** 用户那一句的原文。收尾行不用它。 */
  readonly text: string;
  /** 收尾结局。用户那一句不用它。 */
  readonly outcome: RunOutcome | undefined;
  readonly summary: RunSummary | undefined;
}

/**
 * 一条已冻结的产出。
 *
 * 它带着**取回所需的那个标识**——这不是顺手记下的元数据，而是行内呈现的全部意义：
 * 产出时立刻给出可直接复制的取回命令，用户不必去查文档（design D10）。
 * 少了 `id`，这一行就退化成一句"跑出来了个东西"。
 */
export interface FrozenArtifact {
  readonly kind: 'artifact';
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly bytes: number;
  readonly labels: readonly string[];
  readonly excerpt: string | undefined;
}

export interface FrozenNote {
  readonly kind: 'note';
  readonly level: NoteLevel;
  readonly text: string;
  readonly code: string | undefined;
}

/**
 * 瞬时区的一条通知。**它不是冻结体**，因此不在 `FrozenBody` 里。
 *
 * 这个类型存在的全部理由，就是把「端点没回传缓存写入量」这类旁白挡在对话流之外：
 * 它描述的是这次连接的一个属性，不是这场对话说过的话。混进对话流，它会占掉八行
 * 糊在模型的回答中间——实测里最刺眼的一处就是它。
 */
export interface TransientNotice {
  /** 去重依据：级别 + 码 + 正文。同一条只出现一次。 */
  readonly key: string;
  readonly level: NoteLevel;
  readonly text: string;
  readonly code: string | undefined;
}

/** 一次已有结局的应答。**结局与请求内容都留着**，否则回看时不知道当时批的是什么。 */
export interface FrozenPrompt {
  readonly kind: 'prompt';
  readonly id: string;
  readonly body: PromptBody;
  readonly outcome: PromptOutcome;
  readonly detail: string | undefined;
}

export type FrozenBody =
  FrozenText | FrozenTool | FrozenArtifact | FrozenNote | FrozenPrompt | FrozenTurn;

export interface FrozenEntry {
  /** 稳定且唯一，供 React 做 key。**冻结后不再改变**。 */
  readonly id: string;
  readonly body: FrozenBody;
}

/** 在飞的一次工具调用。渲染成一行，按 `callId` 就地更新——不是顺序追加。 */
export interface ActiveTool {
  readonly runId: string | undefined;
  readonly callId: string;
  readonly name: string;
  readonly category: ToolCategory;
  readonly detail: string | undefined;
  /** 已记录的入参（不透明）：回执晚到时按规格重算 `detail` 用。 */
  readonly subjectInput?: unknown;
  /**
   * 最近一条**已完成**的进度行（以换行收尾的那一行）。
   *
   * **只留最近的一行，不留全文**：进度是"它还活着、正在干什么"的信号，
   * 攒起来就成了日志，而活跃区每帧都要重绘——那正是纪律④要防的东西。
   */
  readonly progress: string | undefined;
  /**
   * 尚未换行的残段。
   *
   * 与 `progress` 分成两个字段，是因为增量**不按行到达**：一条命令的输出会在任意
   * 位置被切开。合成一个字段的话，"上一行已经完了"与"上一行还没写完"就分不出来，
   * 于是逐条到达与整批到达会得出不同的结果——而按帧合并恰恰会让同一批增量
   * 时而逐条、时而整批地进来。
   */
  readonly progressTail: string;
  /** 已完成的输出行数累计。折叠时"隐藏了多少行"就是从它算的。 */
  readonly outputLines: number;
  /** 最近若干行（有界）。展开时看到的就是它。 */
  readonly outputRecent: readonly string[];
  /** 进入活跃集合的顺序号，用于稳定排序（事件到达顺序会交错，排序不能靠它）。 */
  readonly order: number;
}

/** 尚未收尾的一段文本。 */
export interface ActiveSegment {
  readonly segmentId: string | undefined;
  readonly channel: ViewChannel;
  readonly text: string;
}

/**
 * 界面状态。
 *
 * `frozen` 与 `active` 分开放，是四条纪律里第一条的落地：
 *
 *  - **`frozen` 只追加，且每一项只被渲染一次**（ink 的 `<Static>` 只提交新增的尾部）。
 *    它会随会话变长，但增长的是一个不参与 diff 的数组，几百轮之后依然不重排历史。
 *  - **`active` 是"当前在飞的是什么"**，也只有它参与每帧 diff。它的大小由并发的
 *    工具数与未收尾的文本段决定，与会话长度无关——这正是长会话不垮的原因。
 */
export interface TranscriptState {
  readonly runId: string | undefined;
  /** 会话标识。与 `runId` 是两个东西，不互相顶替。 */
  readonly sessionId: string | undefined;
  readonly frozen: readonly FrozenEntry[];
  readonly activeTools: readonly ActiveTool[];
  /** 每个通道至多一段未收尾的文本。 */
  readonly activeSegments: readonly ActiveSegment[];
  /**
   * 当前待应答的请求。**至多一个**：运行在请求上阻塞，第二个请求要等第一个有结局。
   * 它在活跃区，因为它正等着用户动手。
   */
  readonly prompt: PromptView | undefined;
  readonly run: RunFinishedView | undefined;
  /** 思考通道**默认折叠**：它是过程，不是答案，展开是用户主动的选择。 */
  readonly reasoningExpanded: boolean;
}
