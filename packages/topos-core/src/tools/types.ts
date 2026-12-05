/**
 * 内置工具面的**定义**（design `topos-agent-loop` D5）。
 *
 * 三条贯穿全模块的取舍，写在这里是因为后来者最容易在这三处犯错：
 *
 *  1. **工具不抛错，工具返回结果。** 业务失败（文件不存在、命令非零退出、
 *     未匹配）不是异常——它们要原样回给模型让它换路（design D3）。抛出去的
 *     异常只会在循环里被裹成一句泛化的「工具失败」，把模型唯一能据以纠错的
 *     信息扔掉。**只有调用方自己写错了工具的用法（如构造期传了非法配置）才抛。**
 *  2. **结构化在先，文本在后。** `code` / `exitCode` 是给循环与宿主看的；
 *     `output` 是给模型看的。二者都必须存在：只给文本，调用方就得去匹配文案；
 *     只给结构，模型就什么都看不到。
 *  3. **不试图理解命令意图。** 安全边界由沙箱强制（`topos-sandbox` D1），
 *     本模块没有、将来也不该有任何对命令文本做风险分类的代码。
 */
import type { SandboxExecutionPolicy } from '../exec/sandbox.js';
import type { ModelModality } from '../composition/model-profiles.js';
import type { ApprovalMatcher } from '../protocol/requests.js';
import type { ToolKind } from '../protocol/events.js';
import type { ToolUiPresentation } from '../protocol/tool-presentation.js';
import type { PathResolver } from '../scope/paths.js';
import type { ToolEffect } from '../security/approval-policy.js';
import type { BlobLocator, BlobStore } from '../store/types.js';

import type { ReadLedger } from './ledger.js';
import type { WorkspaceFs } from './ports.js';

/**
 * 工具失败的分类码。**调用方分流靠它，不靠匹配文案。**
 *
 * 分成三组：
 *  - 入参与边界：调用方（模型）自己能改对的；
 *  - 沙箱：`topos-sandbox` D7 的 fail-closed 出口，**命令根本没执行**；
 *  - 执行：命令跑了但结果不理想。
 */
/**
 * 命令工具讲哪种语言。
 *
 * 住在工具层而不是 `src/node/`：它决定的是**装哪一个工具、名字叫什么**，
 * 那是工具面的概念；解析壳的那个适配器只是顺手把它算出来。反过来让工具层
 * 去 import 适配层，目录纪律就破了。
 */
/**
 * 命令类工具的**全部可能名字**（`topos-windows-runnable` D-W1）。
 *
 * Windows 上跑的是 PowerShell，工具名跟着换——名字必须和它实际讲的语言一致。
 * 两个名字是**同一件能力的两种拼法**，不是两个工具：专家白名单、预算、边界守卫
 * 这些「对命令工具做点什么」的地方都必须按这个集合判断，不能与 `'Bash'` 等值比较。
 *
 * 住在这里而不是 `registry.ts`：它是**词汇表**，而 `src/expert/` 这类不认识装配
 * 函数的模块也要引它的值。
 */
export const COMMAND_TOOL_NAMES = ['Bash', 'PowerShell'] as const;

export type CommandToolName = (typeof COMMAND_TOOL_NAMES)[number];

/** 这个名字是不是命令类工具。 */
export function isCommandTool(name: string): boolean {
  return (COMMAND_TOOL_NAMES as readonly string[]).includes(name);
}

export type ShellDialect = 'bash' | 'powershell';

export const TOOL_ERROR_CODES = [
  'invalid-input',
  'path-outside-workspace',
  'file-not-read',
  'no-match',
  'multiple-matches',
  'resource-not-found',
  /**
   * 资源存在过，但内容已被移除（例如被保留策略清理）。
   *
   * 与 `resource-not-found` **必须分开**：前者说「换一个标识再试」，
   * 后者说「这份东西确实存在过，但它的内容没了」。合成一个码，
   * 模型就只能对着一句「找不到」反复猜自己是不是记错了标识。
   */
  'resource-removed',
  /** 审批后重新解析出的真实目标不再落在本次实际授权范围内，工具从未执行。 */
  'approval-target-changed',
  'read-failed',
  'write-failed',
  /**
   * 本次运行的沙箱模式是 `read-only`，写入类工具一律拒绝。
   *
   * 与 `path-outside-workspace` **必须分开**：后者说「换个路径就成」，
   * 前者说「这次运行不许写，换什么路径都一样」。合成一个码，模型只会
   * 把预算烧在换路径重试上。
   */
  'read-only-mode',
  /**
   * 命令跑了，而**沙箱拦下了它的某个动作**（出网、受限系统调用、越界写入……），
   * 且这次运行**不是只读**——只读那一档由 `read-only-mode` 说话，它更具体。
   *
   * ## 为什么非要一个专属码，不能继续落 `command-failed`
   *
   * 落兜底档有两个可证伪的后果，都实测过：
   *
   *  1. **`expectNonZero` 能把它吞掉。** 那一格声明的是"非零退出是预期内的报告"，
   *     而"沙箱拦住了你"不是报告，是拦截。同一条声明不该同时买到这两件事。
   *  2. **退出码 126 / 127 会把它判成 `invalid-call`（完全不计费）。** 而 `126`
   *     ——"找到了但不可执行"——恰恰是 exec 被拦时壳会给出的码。
   *
   * 两者的根是同一句话：`command-failed` 是**兜底**档，而兜底档下面不该藏着一件
   * 有确定归因的事。把它挑出来之后，「被拦下的路各有专属码」这个前提才真的成立
   * ——而 `loop/failure.ts` 那两处细化本来就是照着这个前提写的。
   *
   * **归 `ran-and-failed`**（回给模型 + 计预算），与只读那一档同一条理由：
   * 模型完全可以换一条不碰那个边界的路继续干活，因此不该终止整次运行；
   * 但反复撞同一堵墙的收益恒为零，需要刹车。
   *
   * **不受限那条路永远到不了这里**：`UNCONFINED_ORIGIN` 的拒绝方言是空表，
   * 一次伪造的 `denied` 判决因此判不出来（`bash-unconfined.test.ts` 钉着这条）。
   */
  'sandbox-denied',
  /** 本主机没有可用沙箱后端。**不得降级为不受限执行。** */
  'sandbox-unavailable',
  /** 策略是不受限模式：绕过必须是调用方的显式分支，不是本工具的一种模式。 */
  'sandbox-mode-not-confinable',
  /** 后端报告的执行完整性达不到调用方要求的边界（tasks 5.10）。 */
  'enforcement-insufficient',
  /** 沙箱运行器自己没起来——命令根本没执行，与「命令失败」正交。 */
  'sandbox-runner-failure',
  'launch-failed',
  'timeout',
  'command-failed',
  'search-failed',
  /** 外部工具已执行，但服务器明确返回失败。 */
  'external-tool-failed',
  /** 外部工具在本次调用期间断线或不可达。 */
  'external-tool-unavailable',
] as const;

export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];

/** 工具产生并写入 BlobStore 的媒体或二进制附件。 */
export interface ToolAttachmentRef {
  readonly locator: BlobLocator;
  readonly mediaType: string;
  readonly bytes?: number | undefined;
  readonly name?: string | undefined;
  /**
   * 这份附件进模型历史（投影成 `blob` 块，请求时按定位符取字节发出去）。
   *
   * **只有工具明确置位的才进**：附件的缺省语义是「只以定位符进日志」，一件工具为了
   * 界面或审计挂上的附件不该悄悄进模型请求——纯文本端点收到图像分片会整体拒绝。
   * 置位与否在执行时就定下并随 `tool.result` 落盘，重放据它重建同一份请求。
   */
  readonly modelVisible?: boolean | undefined;
}

/**
 * 一次工具调用的结果。
 *
 * `ok === false` **不等于**「这次轮次要终止」：命令以非零退出结束是一个结果，
 * 不是一个错误（design D3）。终止与否由循环按 `code` 决定，本模块不替它做主。
 */
export interface ToolResult {
  readonly ok: boolean;
  /**
   * 进模型上下文的正文。
   *
   * 普通工具交出完整结果，由分发层在执行后拦截完成后统一生成预览。
   * 范围读取工具可先使用本次输出预算形成完整页，但必须保留准确范围及原件引用。
   */
  readonly output: string;
  readonly code?: ToolErrorCode | undefined;
  /** 溢出后完整内容的定位符（`BlobStore`）。由分发层填写；按范围回读工具可复用原始全文引用。 */
  readonly locator?: BlobLocator | undefined;
  /** 正文是否已被截断。同上，由溢出策略填写。 */
  readonly truncated?: boolean | undefined;
  /**
   * 溢出后**完整内容**的字节数（UTF-8），与预览长度无关。同上，由溢出策略填写。
   *
   * 它要一路带进会话事件：回读工具据它判断范围请求是否越界，而重放日志的人
   * 据它知道「这坨东西有多大」——去对象库里现查一次要多一次 I/O，且对象被清理后就查不到了。
   */
  readonly bytes?: number | undefined;
  /**
   * 命令类工具的退出码。**不是装饰**：把标准输出、标准错误拼起来返回，
   * 模型无法可靠判断命令是否失败（design D5）。被信号杀死时为 `null`。
   */
  readonly exitCode?: number | null | undefined;
  /** 附件以定位符进入日志；只有 `modelVisible` 的那些进模型历史。 */
  readonly attachments?: readonly ToolAttachmentRef[] | undefined;
  /**
   * 这次调用因用户当场取消而没有完成。只在 `ok === false` 时有意义：结局记 `cancelled`，
   * 不做失败分类、不计失败预算，正文照常交还模型，这一轮继续——与用户在审批卡上取消同一语义。
   * 成功结果带它仍是成功。
   */
  readonly cancelled?: true | undefined;
}

/** 内置工具参数模式。保持封闭，避免 `requred` 一类拼写错误静默通过类型检查。 */
export interface ToolInputSchema {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[] | undefined;
}

/**
 * 进度上报通道（协议 `tool.progress`）。
 *
 * 工具**不认识事件面**，也不认识自己的 `callId`——通道由循环层按调用绑定后注入，
 * 工具只管往里写自由文本。这条界线让工具面继续保持对协议的零依赖：
 * 换一套呈现协议，改的是绑定处，不是每一个工具。
 *
 * 三条契约：
 *  - **可缺省**。宿主没有呈现需求时压根不注入，工具照常跑（`context.progress?.()`）。
 *  - **不抛错**。宿主的出口炸了不该把一条本来跑得好好的命令带下水。
 *  - **调用结束即失效**。工具留住引用事后再写，写不出去——落在 `tool.finished`
 *    之后的进度会要求界面给一行已经冻结的内容追加输出，那正是冻结要防的事。
 *
 * **节流责任在发送侧或渲染侧**，不在这里：本通道对每次调用都如实转发。
 */
export type ToolProgressReporter = (text: string) => void;

/** 单次工具正文的可用额度；已经扣除结果信封和批次分隔符。 */
export interface ToolOutputBudget {
  readonly maxCodeUnits: number;
}

/**
 * 一次调用所处的上下文。
 *
 * **策略随调用携带**，与沙箱接缝同规矩（`topos-sandbox` D4）：两个消费者可能在
 * 同一瞬间要不同的边界，把它固定在工具上就表达不出来了。
 */
export interface ToolContext {
  /** 本轮装配并授权的工具，可用于给出可执行的后续操作。 */
  readonly availableTools?: readonly Pick<Tool, 'name' | 'referencedInputModalities'>[];
  /** 分页工具可在构造结果前复用分发层的同一额度。 */
  readonly outputBudget?: ToolOutputBudget | undefined;
  /** 单次调用的取消信号，前台工具据此停止可中止的工作。 */
  readonly signal?: AbortSignal | undefined;
  /** 已经过 `resolveSandboxPolicy` 解析的策略；工作区根即边界判定的依据。 */
  readonly policy: SandboxExecutionPolicy;
  /**
   * 会话确定的默认工作目录，已保证落在工作区内且会话期间不可变。
   *
   * 命令工具可为**单个子进程**接受一个结构化 cwd 覆盖；覆盖不回写这里，
   * 也不改变 `policy.workspaceRoot` 这条沙箱边界。旧调用方未提供时退回工作区根。
   */
  readonly cwd?: string | undefined;
  readonly resolver: PathResolver;
  readonly fs: WorkspaceFs;
  readonly blobs: BlobStore;
  /** 「先读后写」的登记册，生存期是**一次运行**。 */
  readonly ledger: ReadLedger;
  /**
   * 本机的临时区（**已解析的真实路径**），取自沙箱宿主那一份。
   *
   * 它在这里，是为了让文件工具与 `Bash` 用**同一个函数**算可写根
   * （`exec/sandbox.ts` 的 `writableRootsFor`）。不给它的后果说得出口：
   * `workspace-write` 档下 `bash` 写得进 `/tmp` 而 `Write` 写不进——那正是
   * 上游用一个函数消灭掉的不对称，而它不会让任何一条用例变红。
   *
   * 缺省空表：装配点没给就少放行一个目录，是**安全侧**的失败。
   * 真正把它接上的是 `composition/tools.ts`，有接线用例钉着。
   */
  readonly tempDirs?: readonly string[] | undefined;
  /**
   * 数据根（`AGENT_HOME`）。**只用来判「这个落点是不是运行时必需的」**
   * （`scope/runtime-access.ts` 的 `runtimeCriticalReason`），不放行任何东西。
   *
   * 为什么它必须在这里、而不是只在 `scope: 'runtime'` 那条路上：边界跟着模式走
   * 之后，`danger-full-access` 下 `scope: 'workspace'` 也能写到盘上任何位置——
   * 包括 `<home>/users`（会话日志，审计链的根）与 `<home>/bin`（捆绑的 Node）。
   * **放开「能不能写工作区之外」不等于放开「能不能改运行时自己的骨头」**，
   * 而后者的判定本来就只有一份，接上它即可，不必新写一套。
   *
   * 缺省不给即那条保护不生效（老装配与单测）；组合根一律给。
   */
  readonly agentHome?: string | undefined;
  /**
   * 已启用插件声明的数据用途（名词短语），拼进「受保护目录」拒绝回执。core 不认识这些词，
   * 只当普通字符串；缺省即回执退回中性文案（老装配与单测）。
   */
  readonly runtimeStoragePurposes?: readonly string[] | undefined;
  /**
   * 只对当前工具调用生效的结构化授权。循环层从审批结局派生一个新上下文后注入；
   * 基础上下文从不修改，因此下一次调用不会继承本次提权。
   */
  readonly callApproval?: ApprovalMatcher | undefined;
  /**
   * 本次调用的进度上报通道。**由循环层按调用注入**，宿主不必自己接。
   * 缺省即宿主不要进度——工具照跑，只是没人看中间过程。
   */
  readonly progress?: ToolProgressReporter | undefined;
  /**
   * 本次运行的主模型接受图像输入（档案的 `inputModalities` 含 `image`）。
   *
   * `Read` 据它决定图片是返回图像附件还是按二进制失败；循环据它决定要不要按定位符
   * 取字节随请求发出。**同一个事实只在这一处**，两边各判一次就会出现「附件挂上了
   * 却没发」或「发给了不收图的端点」。缺省即不接受。
   */
  readonly imageInput?: boolean | undefined;
}

export interface Tool {
  readonly name: string;
  /** 可通过工作区文件引用处理的输入模态。 */
  readonly referencedInputModalities?: readonly ModelModality[];
  /** 注册面按受信插件清单盖上的所有者；插件自报值会被注册面覆盖。 */
  readonly owner?: string | undefined;
  /** 写进工具事件的通用类别；插件工具由工具所有者声明，core 不按名字猜。 */
  readonly kind?: ToolKind | undefined;
  /** 写入事件与会话日志的展示快照；缺省时消费端按通用工具降级。 */
  readonly uiPresentation?: ToolUiPresentation | undefined;
  readonly description: string;
  readonly inputSchema: ToolInputSchema;
  /** 缺失即未知副作用；严格审批模式不得把未知工具静默当成只读。 */
  readonly security?: ToolSecurityDeclaration | undefined;
  /**
   * 审批之前的入参预检。返回一条失败结果即判定这次调用**必然失败**：不进审批、不执行，
   * 结局就是这条结果；返回 `undefined` 照常审批与执行。
   *
   * 给「入参本身就指不到任何可执行目标」的情形用——让这种调用进审批，审批卡上就是一个
   * 不会发生的操作，而用户在卡上选的「始终允许」会留下一条对应那个目标的持久规则。
   * 只做不碰外部的纯校验；执行时 `execute` 仍须自己再判一次。
   *
   * **只能返回失败**：返回 `ok: true` 的结果被当作 `undefined`，照常审批与执行——这道口子
   * 只让调用更早失败，不能让它跳过审批。抛错与 `execute` 抛错同样折成一条失败结果。
   */
  precheck?(input: unknown): ToolResult | undefined;
  execute(input: unknown, context: ToolContext): Promise<ToolResult>;
}

export interface ToolSecurityDeclaration {
  readonly effect: ToolEffect;
  /**
   * 按入参细化这一次调用的副作用；返回 `undefined` 即沿用 `effect`。审批按细化后的那一档
   * 裁决（只读模式的写入拦截同此）。给「同一件工具里有的动作只读本地数据、有的动作碰外部」
   * 的形态用——让只读的那一类也按声明的最重副作用审批，卡上会是一个不碰外部的操作，
   * 而卡上的「始终允许」放行的却是整件工具的外部动作。
   *
   * **不得抛错**（抛了即按审批失败处理，这次调用不执行）。细化结果**可以比 `effect` 更重**
   * （声明 `read` 的工具对某个入参给 `write`）。core 照单使用，不拿 `effect` 去夹它——
   * 如实声明这次调用做什么，是工具自己的责任。
   */
  effectOf?(input: unknown): ToolEffect | undefined;
  /**
   * 按入参判定这一次调用是否**只认人工当场的单次放行**；返回真即本次审批主体置
   * `userOnce`（语义见 `ApprovalSubject.userOnce`：允许规则、任务预批准、审批模式与完全访问
   * 一律不代放行，候选只有「允许一次」）。给「同一件工具里个别动作不可逆、不该被任何长期
   * 授权代放行」的形态用。
   *
   * **不得抛错**（抛了即按审批失败处理，这次调用不执行）。**置位的调用，其细化后的副作用
   * 不得是 `read`**：只读调用不穿越任何审批边界，闸门会直接放行、不出卡，单次放行就落了空；
   * 因此这种组合（以及副作用缺失）一律按审批失败处理，调用不执行。
   */
  userOnceOf?(input: unknown): boolean | undefined;
  /**
   * 这一次调用要做什么的一句话，原样上审批卡与中央审计；core 不解释内容。
   * core 只做规整：换行折成空格、去掉首尾空白、截到 120 个字符（`loop/tool-authorization.ts` 的 `TOOL_ACTION_MAX_LENGTH`），
   * 规整后为空即视为没有。**不得抛错**（抛了即按审批失败处理，这次调用不执行）。
   */
  actionOf?(input: unknown): string | undefined;
  /** 文件调用的长期候选可建议父目录；匹配和单次执行仍使用完整目标。 */
  readonly pathTarget?: 'file' | 'directory' | undefined;
  /** 搜索可能读取目标目录下任意后代；拒绝规则必须检查覆盖范围。 */
  readonly searchesDescendants?: boolean | undefined;
  /**
   * 工具对 `network` 目标只做**只读取用**（例如 GET 一个网页、发一次查询拿结果）。
   *
   * 标准模式下只有带这个标记、目标是 `network`、且有人值守（或无人值守但本次运行的预批准带
   * `networkAccess: 'read'`）的调用才放行（`security/approval-policy.ts` 的
   * `declaredNetworkRead`）；不声明即照常询问。
   *
   * **这是工具自报的，core 不核实**：工具说自己只读，策略就信。因此它只能由与 core 同信任级的
   * 代码（内置工具与受信插件）声明；不受信的来源（例如外部服务器描述的工具）不得把它
   * 透传上来。
   */
  readonly networkAccess?: 'read' | undefined;
  /** 受信工具可用其独立路径守卫细化写入边界；未提供时沿用工作区守卫。只读模式另行约束。 */
  requiresWriteApproval?(input: unknown, context: ToolContext): boolean | undefined;
  /** 返回经过真实路径或连接摘要规范化的授权目标；无法安全生成时省略并退回精确调用。 */
  target?(input: unknown, context: ToolContext): ApprovalMatcher | undefined;
}

/** 工具配置本身写错了——这属于调用方的编程错误，必须当场抛，不能包成结果。 */
export class ToolConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolConfigError';
  }
}

export function toolFailure(
  code: ToolErrorCode,
  output: string,
  extra: Omit<ToolResult, 'code' | 'ok' | 'output'> = {},
): ToolResult {
  return { ...extra, code, ok: false, output };
}

/** 读一个可能不是对象的入参字段。模型给的东西一律当作不可信的 `unknown`。 */
export function fieldOf(input: unknown, name: string): unknown {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  return (input as Record<string, unknown>)[name];
}

export function stringField(input: unknown, name: string): string | undefined {
  const value = fieldOf(input, name);
  return typeof value === 'string' ? value : undefined;
}
