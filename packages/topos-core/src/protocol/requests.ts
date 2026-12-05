/**
 * Agent 请求：服务端向客户端要一个答复，运行在此阻塞。
 *
 * 只有两类——权限审批与用户提问。多一类就意味着 UI 要多写一条分支，
 * 而绝大多数"新请求"其实是提问的变体。
 */

/**
 * 边界穿越的类型。**枚举，不是自由文本**：
 * 界面靠 `kind` 决定怎么渲染、宿主靠 `kind` 决定默认策略，
 * 一旦退化成人类可读的句子，两边都只能去做字符串匹配。
 */
export const BOUNDARY_VIOLATION_KINDS = [
  'path.outside',
  'path.changed',
  'command.exact',
  'network.egress',
  'delete.bulk',
  'host.tool',
  'tool.side-effect',
  'tool.unknown-side-effect',
  'quota',
] as const;
export type BoundaryViolationKind = (typeof BOUNDARY_VIOLATION_KINDS)[number];

/**
 * 拒绝**是谁做出的**。两类事实性质完全不同，界面与运维都要靠它分流（design D13）：
 *
 * |            | `policy`（路径判定）        | `kernel`（内核强制）           |
 * |------------|-----------------------------|--------------------------------|
 * | 性质       | 我们的规则**推断**它越界    | 系统**事实上**拦下了它         |
 * | 可靠性     | 可能误判；存在 TOCTOU 时间窗| 不可绕过                       |
 * | 审批的意义 | 问用户是否放行是有意义的    | 问了也没用——除非放宽模式重试  |
 * | 诊断含义   | 可能是我们的 bug            | 说明沙箱正在工作               |
 *
 * 不做这个区分的后果很具体：界面无法决定该不该弹审批框，运维无法从日志区分
 * 「策略太严」和「有人在试探边界」。
 */
export const VIOLATION_SOURCES = ['policy', 'kernel'] as const;
export type ViolationSource = (typeof VIOLATION_SOURCES)[number];

/**
 * 所有边界类型共有的来源标注。
 *
 * **可选**：本字段是次版本增补，老发送端不会发它，收到时字段缺失是合法的
 * （见 `version.ts` 对次版本的约定）。缺失表示**来源未声明**，
 * 而 `isKernelEnforced` 对未声明一律返回 `false`——把一个可能误判的推断
 * 当成内核事实，正是这个字段要防的事。
 */
export interface ViolationSourceFields {
  readonly enforcedBy?: ViolationSource;
}

export const ACCESS_MODES = ['read', 'write'] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

export const QUOTA_RESOURCES = ['tokens', 'turns', 'time', 'cost'] as const;
export type QuotaResource = (typeof QUOTA_RESOURCES)[number];

/** 读写落在工作区根之外。 */
export interface PathOutsideViolation extends ViolationSourceFields {
  readonly kind: 'path.outside';
  readonly path: string;
  readonly workspaceRoot: string;
  readonly access: AccessMode;
}

/** 审批后、执行前同一路径解析到了不同的真实位置。 */
export interface PathChangedViolation extends ViolationSourceFields {
  readonly kind: 'path.changed';
  readonly approvedPath: string;
  readonly currentPath: string;
  readonly access: AccessMode;
}

/** 完全访问下首次执行的一条精确命令。 */
export interface ExactCommandViolation extends ViolationSourceFields {
  readonly kind: 'command.exact';
  readonly shell: 'bash' | 'powershell';
  readonly command: string;
  readonly cwd: string;
  readonly sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access';
}

/** 出网。`host` 不做解析，原样呈现给用户判断。 */
export interface NetworkEgressViolation extends ViolationSourceFields {
  readonly kind: 'network.egress';
  readonly host: string;
  readonly port?: number;
  readonly protocol?: string;
}

/** 批量删除。`count` 独立于 `paths`——后者可截断，前者必须是真实总数。 */
export interface DeleteBulkViolation extends ViolationSourceFields {
  readonly kind: 'delete.bulk';
  readonly count: number;
  readonly paths: readonly string[];
  readonly root?: string;
}

/** 调用宿主提供的工具（可产生工作区之外的副作用）。 */
export interface HostToolViolation extends ViolationSourceFields {
  readonly kind: 'host.tool';
  readonly provider?: string;
  readonly service?: string;
  readonly tool: string;
  readonly configDigest?: string;
  readonly scope?: string;
  /** 可向用户展示的脱敏访问地址；不得包含凭据、查询参数或片段。 */
  readonly address?: string;
}

/** 工具没有安全声明；严格模式不能把未知副作用当成纯读取。 */
export interface UnknownToolSideEffectViolation extends ViolationSourceFields {
  readonly kind: 'tool.unknown-side-effect';
  readonly tool: string;
  readonly inputHash: string;
}

/** 已声明的工具副作用；严格模式下即使未越过沙箱边界也需要审批。 */
export interface ToolSideEffectViolation extends ViolationSourceFields {
  readonly kind: 'tool.side-effect';
  readonly tool: string;
  readonly effect: 'write' | 'process' | 'external' | 'destructive';
}

/** 触及预算上限，需要用户决定是否放行。 */
export interface QuotaViolation extends ViolationSourceFields {
  readonly kind: 'quota';
  readonly resource: QuotaResource;
  readonly limit: number;
  readonly requested: number;
}

/**
 * 判定是否为**内核事实上**拦下的越界。
 *
 * 来源未声明时返回 `false`：把推断当事实，会让界面对一个可能是我们自己 bug 的
 * 拒绝放弃询问用户。宁可多问一次，也不能少问。
 */
export function isKernelEnforced(violation: ViolationSourceFields): boolean {
  return violation.enforcedBy === 'kernel';
}

export type BoundaryViolation =
  | PathOutsideViolation
  | PathChangedViolation
  | ExactCommandViolation
  | NetworkEgressViolation
  | DeleteBulkViolation
  | HostToolViolation
  | ToolSideEffectViolation
  | UnknownToolSideEffectViolation
  | QuotaViolation;

/** 宿主规范化并冻结后生成的规则匹配目标。 */
export type ApprovalMatcher =
  | { readonly kind: 'path'; readonly root: string; readonly access: AccessMode }
  | {
      readonly kind: 'command';
      readonly shell: 'bash' | 'powershell';
      readonly cwd: string;
      readonly sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access';
      readonly commandHash: string;
    }
  | {
      readonly kind: 'command-pattern';
      readonly shell: 'bash' | 'powershell';
      readonly cwd: string;
      readonly sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access';
      /** 模式只匹配单个简单命令，复合调用的每项都须获准。 */
      readonly patterns: readonly string[];
    }
  | {
      readonly kind: 'network';
      readonly protocol: string;
      readonly host: string;
      readonly port: number;
    }
  | {
      readonly kind: 'external-tool';
      readonly provider: string;
      readonly service?: string;
      readonly tool?: string;
      readonly configDigest: string;
    }
  | { readonly kind: 'bulk-delete'; readonly root: string; readonly maxCount: number }
  | { readonly kind: 'quota'; readonly resource: QuotaResource; readonly max: number }
  | { readonly kind: 'exact-call'; readonly toolId: string; readonly inputHash: string }
  /**
   * **这个工具在这个沙箱模式下，本次会话内不再逐条询问。**
   *
   * ## 为什么需要一档这么宽的
   *
   * 另外两档按"这一次调用"认身份：`command` 是整条命令的 SHA-256，`exact-call` 是整份
   * 入参的摘要。它们**下一次调用必然不匹配**——换一个字节就是另一条规则。实测 995 条
   * 真实 `Bash` 调用里只有 17.5% 推得出可复用的 `command-pattern`（其余是带 heredoc、
   * `$(...)`、内嵌脚本的复合命令，**本来就推不出安全的模式**：把解析器放宽到把 `$`、
   * 反斜杠与重定向统统放行，覆盖率也只到 22.4%）。于是那 78% 的调用，用户唯一的持久
   * 选项等于没有——一次会话点 81 次审批就是这么来的。
   *
   * ## 它宽在哪儿、不宽在哪儿
   *
   *  - **只对 `command` 与 `exact-call` 这两类目标生效**（`approval-policy.ts` 的
   *    `toolGrantApplies`）。它答的是"这个工具为它自己的日常动作问得太频"，
   *    **不是**"让这个工具越过某条边界"——路径越界、网络出网、批量删除、配额那几类
   *    各自绑着一个具体资源，一条按工具给的规则不该盖过它们。
   *  - **绑沙箱模式**。会话中途从只读换到完全访问是一次扩大，先前那次放行不跟着走。
   *  - **会话级随任务消失；长期的（工作区级）要先开高风险长期授权**
   *    （`assertPersistableApprovalRule` 那道闸）。一条"这个工具永远别问"的规则活得比
   *    任何人的记忆都长，因此它不能是点一下就有的：换来的是绑沙箱模式、显式开启那个
   *    开关、进「授权规则」列表可停用可撤销。完全访问下不论作用域都要过这道闸。
   *  - **压不过强制拦截**：内核事实上拦下的越界照旧不看规则。
   */
  | {
      readonly kind: 'tool';
      readonly toolId: string;
      readonly sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access';
    };

export interface ApprovalCandidate {
  /** 不透明编号；应答端只能回传这一格，不能自造更宽的匹配器。 */
  readonly id: string;
  readonly action: 'allow' | 'deny';
  readonly scope: 'call' | 'session' | 'workspace';
  /** 宿主冻结的实际授权范围；客户端只能选择，不能自行扩大。 */
  readonly matcher?: ApprovalMatcher;
}

/**
 * 审批四态。
 *
 * `unavailable` = **没有可用的应答通道**（无交互界面、无人值守），
 * 它不是"用户拒绝"。把两者混同，等于让无人值守环境永远表现得像被人否决，
 * 调用方也就无从选择"降级执行"或"挂起等人"这类策略。
 */
export const APPROVAL_DECISIONS = ['allowed-once', 'rejected', 'cancelled', 'unavailable'] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/** 是否放行。只有 `allowed-once` 为真。 */
export function isApproved(decision: ApprovalDecision): boolean {
  return decision === 'allowed-once';
}

/** 是否存在应答通道。用于把"没人可问"与"问了被否"区分开。 */
export function hasApprovalChannel(decision: ApprovalDecision): boolean {
  return decision !== 'unavailable';
}

/**
 * 发起这次审批的执行方（不是平台主循环时才有）。
 *
 * `name` 是执行方给出的显示名，`product` 是不透明的品牌种子（平台认得的取品牌图标，认不出不画），
 * 与 `ExtensionSpeaker` 同一套约定；`owner` 是执行方所属的扩展标识（与工具的 `owner` 同义），
 * 由宿主按端口身份盖章，载荷自报的一律不认，界面不显示。
 */
export interface PermissionRequester {
  readonly name: string;
  readonly product?: string | undefined;
  readonly owner: string;
}

/**
 * 执行方申请的动作类别：执行命令、写入文件、访问网络、调用工具、向运行中的命令发送输入。
 *
 * 界面据它取卡片标题，不把执行方自带的展示名当标题上屏；平台主循环的请求不带它，标题仍取 `toolName`。
 */
export const PERMISSION_CATEGORIES = [
  'command',
  'file-write',
  'network',
  'tool',
  'command-input',
] as const;
export type PermissionCategory = (typeof PERMISSION_CATEGORIES)[number];

export interface PermissionRequest {
  /** 执行方身份；缺省即平台自己的主循环。 */
  readonly requester?: PermissionRequester;
  /** 执行方申请的动作类别（见 {@link PERMISSION_CATEGORIES}）；缺省即按 `toolName` 呈现。 */
  readonly category?: PermissionCategory;
  /** 宿主从冻结入参提取的完整命令，敏感原因可以同时仍是路径或批量删除。 */
  readonly command?: string;
  readonly type: 'permission';
  readonly violation: BoundaryViolation;
  /** 触发审批的工具调用，便于界面把审批挂在对应的调用卡片上。 */
  readonly callId?: string;
  readonly toolName?: string;
  /** 宿主生成的最小权限候选；客户端只能选择，不能扩写。 */
  readonly candidates?: readonly ApprovalCandidate[];
  readonly approvalMode?: 'standard' | 'strict' | 'autonomous';
  readonly approvalModeSource?: 'user-default' | 'workspace-override';
  readonly effect?: 'read' | 'write' | 'process' | 'external' | 'destructive' | 'unknown';
  readonly target?: ApprovalMatcher;
  /** 这一次调用要做什么的一句话，由工具给出、单行且有长度上限；平台不解释内容。 */
  readonly action?: string;
  /** 这张卡只能允许一次：候选只有「允许一次」，任何长期授权都不代放行。缺省即普通审批。 */
  readonly userOnce?: true;
  /** 工具的展示名；没有类别时界面据它取卡片标题，缺省即按 `toolName` 呈现。 */
  readonly toolTitle?: string;
}

export interface InputChoice {
  readonly id: string;
  readonly label: string;
}

/**
 * 插件拥有的输入配置界面描述。
 *
 * 平台只按插件与 surface 标识路由，绝不解释 `payload`。插件未安装或旧客户端不认识
 * 该 surface 时，仍可按 InputRequest 的 choices / 自由文本完成降级应答。
 */
export interface InputRequestConfiguration {
  readonly pluginId: string;
  readonly surfaceId: string;
  readonly payload: unknown;
}

export interface InputRequest {
  /** v1.35：插件输入 surface；旧客户端仍可按 choices / 自由文本应答。 */
  readonly configuration?: InputRequestConfiguration;
  readonly type: 'input';
  readonly prompt: string;
  /** 给定选项时界面可渲染成选择题；为空则是自由文本。 */
  readonly choices?: readonly InputChoice[];
  /** 选项是辅助动作，用户仍可提交不在选项中的自由值。 */
  readonly allowCustom?: boolean;
  /** 多选模式；缺省为单选。 */
  readonly multiple?: boolean;
  readonly multiline?: boolean;
  readonly defaultValue?: string;
  /** 需要用户在外部页面完成操作时展示的链接；客户端不得自动打开。 */
  readonly url?: string;
}

/** 协议本版已定义的全部请求。 */
export type KnownAgentRequest = PermissionRequest | InputRequest;

/**
 * 未知请求的保留类型名。语义与 `UNKNOWN_EVENT_TYPE` 完全一致：
 * 保留字面量做判别值，既让未知类型解码成功，又不牺牲 switch 的穷尽性检查。
 */
export const UNKNOWN_REQUEST_TYPE = '$unknown';

/**
 * 逃生舱：本端不认识的请求，载荷原样保留。
 *
 * 界面拿它无法渲染具体交互，但**仍拿得到帧上的 `id`**，因此可以照常回一个
 * `{ type: 'input', outcome: 'unavailable' }`——"没有可用的应答通道"正是这种情形的准确描述。
 * 也正因为总有这条退路，应答载荷（`ReplyPayload`）不需要逃生舱：它只回应本端确实发出过的请求。
 */
export interface UnknownAgentRequest {
  readonly type: typeof UNKNOWN_REQUEST_TYPE;
  readonly unknownType: string;
  readonly payload: unknown;
}

export type AgentRequest = KnownAgentRequest | UnknownAgentRequest;

export type KnownAgentRequestType = KnownAgentRequest['type'];
export type AgentRequestType = AgentRequest['type'];

/** 同 `KNOWN_EVENT_TYPES`：漏登记一个已知类型即编译失败。 */
const KNOWN_REQUEST_TYPES: Readonly<Record<KnownAgentRequestType, true>> = {
  permission: true,
  input: true,
};

export const AGENT_REQUEST_TYPES = Object.keys(
  KNOWN_REQUEST_TYPES,
) as readonly KnownAgentRequestType[];

/** 只认协议已定义的请求类型；逃生舱的保留名不算已知类型。 */
export function isAgentRequestType(value: unknown): value is KnownAgentRequestType {
  return typeof value === 'string' && Object.hasOwn(KNOWN_REQUEST_TYPES, value);
}

export function unknownAgentRequest(unknownType: string, payload: unknown): UnknownAgentRequest {
  return { type: UNKNOWN_REQUEST_TYPE, unknownType, payload };
}

export function isUnknownAgentRequest(request: AgentRequest): request is UnknownAgentRequest {
  return request.type === UNKNOWN_REQUEST_TYPE;
}

export function isKnownAgentRequest(request: AgentRequest): request is KnownAgentRequest {
  return request.type !== UNKNOWN_REQUEST_TYPE;
}

export interface PermissionReply {
  readonly type: 'permission';
  readonly decision: ApprovalDecision;
  readonly reason?: string;
  /** 对应 `PermissionRequest.candidates` 中的一项。 */
  readonly candidateId?: string;
  /** 缺省只放行当前调用；工作区授权由宿主持久化并负责失效。 */
  readonly approvalScope?: 'workspace';
}

/** 提问的结局与审批同构：答了 / 取消 / 无通道。 */
export const INPUT_OUTCOMES = ['answered', 'cancelled', 'unavailable'] as const;
export type InputOutcome = (typeof INPUT_OUTCOMES)[number];

export interface InputReply {
  readonly type: 'input';
  readonly outcome: InputOutcome;
  /** 仅 `outcome === 'answered'` 时有意义。 */
  readonly value?: string;
  readonly choiceId?: string;
  /** 多选回答；声明顺序由客户端保留。 */
  readonly choiceIds?: readonly string[];
}

export type ReplyPayload = PermissionReply | InputReply;
