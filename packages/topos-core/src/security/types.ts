/**
 * 审批面的词汇表（design D7）。
 *
 * 三条贯穿本模块的取舍，写在这里是因为它们决定了下面每一个类型的形状：
 *
 *  1. **「不可用」不是「拒绝」。** 前者说的是"没有可用的应答通道"，后者说的是
 *     "问了，被否了"。把两者合并，无人值守环境就永远表现得像被人否决，
 *     调用方也就无从选择"挂起等人"或"按部署策略放行"这类策略（协议层的
 *     `ApprovalDecision` 已经把这条分开，本模块只是不许把它合回去）。
 *  2. **两条路径的降级方向相反，但相反到"可逆"为止。** 权限审批超时、通道故障一律
 *     fail-closed；用户提问问不到人时可以"按合理默认继续"——**只对可逆或低风险的选择**。
 *     不对称的理由是代价不对称：少问一次问题最多让答案变差，少拦一次越权则是一个洞。
 *     可这条理由在**不可逆**的动作上不成立：删除、覆盖、对外发送一旦按默认做下去，
 *     "答案变差"就等同于"没有退路"。因此提问侧的宽容自带一条例外条款
 *     （见 `ask.ts` 的 `decisionRule`），两条路径的谨慎程度在那里重新对齐。
 *  3. **审批时呈现给用户的那份参数，就是执行时用的那份。** 因此 `input` 在
 *     `authorize()` 里被**快照并冻结**，此后无论谁改原对象都影响不到它——
 *     "批准与执行之间参数被替换"是审批机制最经典的一个绕过。
 */
import type { ConfinedSandboxMode } from '../exec/sandbox.js';
import type {
  ApprovalDecision,
  BoundaryViolation,
  BoundaryViolationKind,
  InputChoice,
  InputRequest,
  PermissionReply,
  PermissionRequest,
  ApprovalCandidate,
  ApprovalMatcher,
  PermissionCategory,
  PermissionRequester,
} from '../protocol/requests.js';
import type {
  ApprovalDecisionSource,
  ApprovalMode,
  ApprovalModeSource,
  ApprovalPolicyDecision,
  ApprovalRule,
  ToolEffect,
} from './approval-policy.js';

/**
 * 裁决的**成因**。
 *
 * 与 `ApprovalDecision`（结局）分成两条轴：结局回答"放不放行"，成因回答"为什么"。
 * 合成一条轴就必须在"超时导致的拒绝"和"用户按下的拒绝"之间二选一——
 * 而它们对宿主的意义完全不同（前者该提示用户回来看一眼，后者不该）。
 */
export const APPROVAL_CAUSES = [
  /** 这次调用压根没穿越任何边界，无需审批。 */
  'not-required',
  'answered',
  /** 宿主没有提供权限应答通道。 */
  'no-channel',
  'timeout',
  /** 请求没能送达（通道抛错）。**权限路径下仍是拒绝**。 */
  'send-failed',
  'aborted',
  /** 应答回填的审批标识与本次不符——串台的应答绝不放行。 */
  'mismatched',
  /**
   * **按任务预先批准的策略放行**——不是人按下的同意。
   *
   * 为什么非得单开一格：`answeredVerdict` 给放行填的固定文案是「用户本次允许该操作。」，
   * 于是**机器放行与人点头在 `ApprovalOutcome` 里逐字节不可区分**。事后要回答
   * 「这次是谁放的行」，就只剩下猜。
   *
   * 只增不减，且加在末尾：这个闭集被当作词汇表逐项比对（`test/loop/public-surface.test.ts`），
   * 插在中间会让一次纯增补看起来像一次改动。
   */
  'preapproved',
  /** 用户选择的长期或任务授权未能保存，操作未执行。 */
  'persistence-failed',
] as const;
export type ApprovalCause = (typeof APPROVAL_CAUSES)[number];

/**
 * {@link UnattendedPreapproval} 的品牌符号。
 *
 * `declare const` 而不是真的建一个符号：这一行**编译后一个字节都不剩**，它存在的全部
 * 意义是给下面那个接口一个包外造不出来的键。刻意**不转出**——转出了，包外就能自己
 * 拼一份带品牌的对象，那道闸也就回到了"纪律"。
 *
 * 类型声明产出（`tsconfig.build.json`）照旧：`tsc` 会把这一行原样写进 `.d.ts`，
 * 消费方拿得到类型、造不出值。
 */
declare const UNATTENDED_PREAPPROVAL_BRAND: unique symbol;

/**
 * **一份任务的预先批准**：无人值守时，这条任务可以自行放行到什么程度。
 *
 * 它是三种寿命里的第三种（design §3.5）：部署默认管一次运行、会话同意管一次调用或
 * 一条会话，而它随任务定义走、**跨会话常驻**——它的寿命与修改路径由调用方决定，
 * core 不认识那条路径长什么样。
 *
 * 两半合在一个值对象里，因为**单独任何一半都有洞**：只收窄可写集合挡不住工作区内的
 * `rm -rf`，只按类别放行挡不住逐个文件覆写。拆成两个配置项就等于允许只配一半。
 *
 * **只能由 `parseUnattendedPreapproval` 造出来**（`security/approval.ts`），而这件事由
 * 下面那个品牌字段**在编译期强制**，不是一条靠人记住的纪律。那道闸是 fail-closed 的：
 * `danger-full-access` 与未知值一律拒。理由很具体——`isUnrestricted` 下调用方走**显式
 * 分支直接启动原命令行、根本不进接缝**，`assertConfinedPolicy` 沿途一次都不会响；
 * 而这份配置来自一份可以被手改的 JSON，类型系统在那里一点忙帮不上。
 *
 * **品牌拦得住的是"凭空造一份"，不是"绕不过去"。** 剩下两条路，都得显式写出来：
 *
 *  1. `as UnattendedPreapproval`——清单以 `grep 'as UnattendedPreapproval'` 为准
 *     （这里不复述份数：一个会过期的数字比没有数字更糟）。今天那份清单上产线一处都没有，
 *     全部落在用例里，且都是刻意伪造一份来验证「解析层之外那一层也拦得住」
 *     （`test/security/preapproval.test.ts`、`test/loop/preapproval-enforcement.test.ts`）。
 *  2. `{ ...合法的一份, allowedViolations: ['delete.bulk'] }`——**摊开会把品牌一起带过来**
 *     （实测：TypeScript 的对象展开保留符号键），因此这条路一句 `as` 都不用写，
 *     上面那个 grep 也照不到它。它的前提是手里先有一份走过解析层的值，仓里今天没有
 *     任何一处这么做。
 *
 *     **三道闸里只有这一道是靠展开打得开的**，别把另外两道也算进来：`approvedMode`
 *     那一格的类型是 `ConfinedSandboxMode`，`danger-full-access` 压根不在里面
 *     （实测 `{ ...合法的一份, approvedMode: 'danger-full-access' }` 报 TS2322，
 *     根本轮不到品牌去挡）；未知类别同理被 `BoundaryViolationKind` 挡住。而
 *     `delete.bulk` **是**一个合法的 `BoundaryViolationKind`——它不该被预先放行是
 *     一条**语义**裁决，类型层表达不了，`parseUnattendedPreapproval` 是它唯一的落点。
 *     所以下面那句「`delete.bulk` 永远不在其中」，恰恰是这条展开路打得开的那一格。
 *
 *     真要把它也焊死，得让本类型不可展开（例如把两个字段收进一个不可枚举的载荷里），
 *     代价是每个读取点都要改——不值。**第二道防线因此不能省**：`applyPreapproval`
 *     对 `delete.bulk` 再拒一次，那一层拦的正是这条路（见 `approval.ts` 的
 *     `NEVER_PREAPPROVABLE_VIOLATION_KINDS`）。如实记着比假装焊死了强。
 *
 * 品牌真正买到的是：从此绕过解析层必须留下一处**源码上看得出来**的痕迹，而在此之前
 * 旁路与合法构造长得一模一样。
 */
export interface UnattendedPreapproval {
  /**
   * 品牌字段。**只有类型，没有运行期存在**——它不占一个字节，值对象上找不到这个键。
   *
   * 用 `unique symbol` 而不是一个字符串键（`readonly __brand: 'preapproval'` 那种）：
   * 字符串键谁都写得出来，只是要多打几个字；这个符号**没有从模块转出**，因此"自己补一个
   * 品牌字段"这条路在包外根本走不通——包外拿不到这个键。（拿得到品牌的另一条路是
   * 摊开一份合法的值，见接口上那段第 2 条。）
   */
  readonly [UNATTENDED_PREAPPROVAL_BRAND]: true;
  /** 这条任务跑在哪一档。**类型层就排除了 `danger-full-access`**。 */
  readonly approvedMode: ConfinedSandboxMode;
  /**
   * 预批准放行的边界类别。
   *
   * 空数组是合法的一份：它表达「按这一档跑，且什么都不预先放行」。
   * `delete.bulk` 永远不在其中——见 `NEVER_PREAPPROVABLE_VIOLATION_KINDS`。
   */
  readonly allowedViolations: readonly BoundaryViolationKind[];
  /**
   * 这份预批准在界面上叫什么（由授予它的一方命名），用于拒绝与放行的文本。
   * 缺省时文本用中性称呼；放行文本写进事件，因此日志可重建。
   */
  readonly label?: string;
  /**
   * 无人值守时，工具自报的只读网络取用能不能按标准模式放行。
   *
   * `'none'`（缺省）：维持「无人值守即拒」；`'read'`：与有人值守时同一条判据
   * （`approval-policy.ts` 的 `declaredNetworkRead`），放行来源记 `task-preapproval`。
   * 严格模式不受它影响。取名对齐 `ToolSecurityDeclaration.networkAccess`：工具说「我只读」，
   * 预批准说「这次无人值守的运行接受工具的这句自报」。
   *
   * 它是值对象上独立的一格，不挤进 `allowedViolations`：只读网络取用不是越界，
   * 而 `tool.side-effect` / `network.egress` 两个候选类别一个过宽、一个方向错
   * （裁决见 openspec「按任务放开只读网络取用」design §1.1）。
   *
   * 接口上那段第 2 条的展开旁路对这一格同样成立（`'read'` 是合法值，类型拦不住）。与
   * `delete.bulk` 不同，`'read'` 本来就是允许配置的值——伪造出来的东西用户在配置里也配得出来，
   * 所以**不设第二道防线**，如实记在这里。
   */
  readonly networkAccess: 'none' | 'read';
}

/** 被审批的对象：一次具体的工具调用。 */
export interface ApprovalSubject {
  readonly callId: string;
  readonly toolName: string;
  readonly input: unknown;
  /** 工具声明的副作用；缺失时策略按未知副作用处理。 */
  readonly effect?: ToolEffect | undefined;
  /** 宿主按真实路径、连接摘要等冻结出的结构化目标。 */
  readonly target?: ApprovalMatcher | undefined;
  readonly pathTarget?: 'file' | 'directory' | undefined;
  /**
   * 这次运行的沙箱模式。用于按工具放行（`ApprovalMatcher` 的 `tool`）和完全访问免人工审批：
   * 它绑在模式上，而模式不在任何一个目标匹配器里（`command` 只带命令哈希）。
   *
   * 可缺省：拿不到就不生成那一档候选（fail-closed）。缺省一个值等于替用户假定边界。
   */
  readonly sandboxMode?: 'read-only' | 'workspace-write' | 'danger-full-access' | undefined;
  readonly searchesDescendants?: boolean | undefined;
  /** 工具声明对 `network` 目标只做只读取用（`ToolSecurityDeclaration.networkAccess`）。 */
  readonly networkAccess?: 'read' | undefined;
  /** 当前沙箱的结构化边界要求显式批准，本字段不改变沙箱本身。 */
  readonly requiresApproval?: boolean | undefined;
  /** 发起审批的执行方；原样带进请求帧，供界面标出请求方。缺省即平台主循环。 */
  readonly requester?: PermissionRequester | undefined;
  /** 执行方申请的动作类别；原样带进请求帧，供界面取卡片标题。缺省即按工具名呈现。 */
  readonly category?: PermissionCategory | undefined;
  /**
   * **只认人工当场的单次放行。** 置位后：强制保护与拒绝规则照常裁决；允许规则、任务预批准、
   * 审批模式与完全访问一律不代放行；沙箱为只读时直接拒绝（只读执行方不得申请越界）；
   * 无人值守判 `no-channel`；否则询问，且候选只有「允许一次」那一项。
   *
   * 两个置位处：执行方的越界申请恒置位；管线按工具声明的 `userOnceOf` 逐次置位。
   */
  readonly userOnce?: true | undefined;
  /**
   * **人工当场放行时可选「本次任务期间」。** 只与 {@link userOnce} 同用，放宽它的两处：
   *
   *  - 候选在「允许一次」之外多一档会话级允许，匹配目标与这一次的目标相同；目标是逐次入参摘要
   *    （`exact-call`）时不给——那种目标下一次几乎不会再命中，给了就是一个名不副实的选项；
   *  - 本会话的允许规则（用户在这条会话里当场选过的会话级授权）命中即放行，来源记允许规则。
   *
   * 长期（工作区 / 用户级）允许规则、任务预批准、审批模式与完全访问仍不代放行；只读执行方仍直接拒绝。
   * 置位处：执行方的越界申请（宿主的会话控制端口）。
   */
  readonly userSessionGrant?: true | undefined;
  /** 这一次调用要做什么的一句话（工具声明的 `actionOf`，已规整为单行并截断）；原样进请求与中央审计。 */
  readonly action?: string | undefined;
  /** 工具的展示名（`Tool.uiPresentation.title`）；原样带进请求，供界面取卡片标题。 */
  readonly toolTitle?: string | undefined;
}

export interface LoadedApprovalPolicy {
  readonly mode: ApprovalMode;
  readonly modeSource: ApprovalModeSource;
  readonly rules: readonly ApprovalRule[];
  readonly unattended?: boolean | undefined;
  readonly taskPreapproved?: boolean | undefined;
  readonly allowHighRiskPersistentGrants?: boolean | undefined;
}

export interface ApprovalPolicyRuntime {
  /** 宿主校验候选可保存性；生成时过滤，提交时再次检查，失败不降级授权。 */
  validateSelection?(candidate: ApprovalCandidate): Promise<void>;
  /** 每次调用重新读取，以便并行宿主写入的规则立即生效。 */
  load(): Promise<LoadedApprovalPolicy>;
  isTaskPreapproved?(violation: BoundaryViolation | undefined): boolean;
  readonly audit?: ApprovalAuditRuntime | undefined;
  /** 仅准备候选，不得使规则可见；闸门在裁决审计成功后调用 publish。 */
  prepareSelection?(
    candidate: ApprovalCandidate,
    context: ApprovalContext,
  ): Promise<{
    readonly ruleId?: string | undefined;
    readonly publish: () => Promise<void>;
    /** 发布自身失败时撤回可能已落盘的部分结果。 */
    readonly rollback?: (() => Promise<void>) | undefined;
  }>;
  /** 更新长期规则命中统计；统计失败不得改变本次安全裁决。 */
  recordRuleHit?(ruleId: string): Promise<void>;
}

export interface PreparedApprovalPolicy extends ApprovalPolicyDecision {
  readonly effect: ToolEffect;
  readonly target: ApprovalMatcher;
  readonly candidates: readonly ApprovalCandidate[];
}

/**
 * 应答方拿到的上下文。
 *
 * `input` 是**冻结后的快照**，也就是"呈现给用户看的那份参数"；
 * `ApprovalOutcome.input` 与它是同一个引用，执行时用的正是它。
 * 这条同一性是「批准后不重新解析参数」的实现方式，也是它的验收点。
 */
export interface ApprovalContext {
  readonly approvalId: string;
  readonly callId: string;
  readonly toolName: string;
  readonly input: unknown;
  readonly signal: AbortSignal | undefined;
  readonly auditId?: string | undefined;
  /**
   * 闸门不再等这次应答时中止（已答、超时、运行中止都算）。应答方据此收回自己摆出去的卡片：
   * 超时之后卡片若还留着，点下去只会得到一个闸门早已不认的答复。只在交给应答方的那份上下文里有。
   */
  readonly withdrawn?: AbortSignal | undefined;
}

export interface ApprovalAuditRuntime {
  requested(input: {
    readonly context: ApprovalContext;
    readonly policy: PreparedApprovalPolicy;
    readonly violation: BoundaryViolation | undefined;
    /** 审批主体的操作说明（`ApprovalSubject.action`）；只进中央审计，会话日志的摘要事件不带。 */
    readonly action?: string | undefined;
  }): Promise<string>;
  resolved(outcome: ApprovalOutcome): Promise<void>;
  execution?(
    approval: ApprovalOutcome,
    result: {
      readonly ok: boolean;
      readonly code?: string | undefined;
      readonly exitCode?: number | null | undefined;
    },
  ): Promise<void>;
  failed?(phase: 'before' | 'after', error: unknown): void;
}

/**
 * 权限应答。允许回填 `approvalId`：回填了就必须对得上，
 * 对不上一律判拒绝——一个串台的"同意"比没有审批更危险。
 */
export interface PermissionAnswer extends PermissionReply {
  readonly approvalId?: string;
}

export type PermissionResponder = (
  request: PermissionRequest,
  context: ApprovalContext,
) => Promise<PermissionAnswer>;

export interface ApprovalOutcome {
  readonly approvalId: string;
  readonly callId: string;
  readonly toolName: string;
  readonly decision: ApprovalDecision;
  readonly cause: ApprovalCause;
  /** 审批时冻结的参数快照。**执行必须用它**，不得回头去读原始调用。 */
  readonly input: unknown;
  /** 给模型的那份：拒绝时作为工具结果正文（「本次操作未执行：<原因>。重试无效，请<下一步>」）。 */
  readonly modelText: string;
  /** 给人的那份：进安全审计记录，按面向用户的措辞写（发生了什么、为什么、接下来做什么）。 */
  readonly userText: string;
  /**
   * @deprecated 同 `modelText`。拆字段之前它一身二用；为不改既有字段的含义，保留为
   * `modelText` 的同义旧字段，新代码读 `modelText` / `userText`。
   */
  readonly reason: string;
  readonly violation: BoundaryViolation | undefined;
  readonly decisionSource?: ApprovalDecisionSource | undefined;
  readonly matchedRuleId?: string | undefined;
  readonly matchedRuleIds?: readonly string[] | undefined;
  readonly mode?: ApprovalMode | undefined;
  readonly modeSource?: ApprovalModeSource | undefined;
  readonly auditId?: string | undefined;
  readonly actualScope?: 'call' | 'session' | 'workspace' | 'user' | undefined;
  readonly grantedMatcher?: ApprovalMatcher | undefined;
  /** 策略判定时的实际目标，独立于用户选取的更宽授权候选。 */
  readonly evaluatedTarget?: ApprovalMatcher | undefined;
}

/**
 * 边界判定。返回 `undefined` 即本次调用没有穿越任何需要人过目的边界。
 *
 * **缺省是"没有边界判定器就没有审批"**，而不是"没有判定器就一律拦下"：
 * 边界的定义是部署方的事（哪些路径算越界、出网算不算），库替它猜一个默认值，
 * 结果要么是所有部署都被无意义的弹窗淹没，要么是所有部署都以为自己受保护。
 */
export type BoundaryGuard = (subject: ApprovalSubject) => BoundaryViolation | undefined;

export interface ApprovalGate {
  /** 走一次完整的审批：判边界 → 冻结参数 → 问 → 归档裁决。 */
  authorize(subject: ApprovalSubject): Promise<ApprovalOutcome>;
  /** 已作出的全部裁决，按发生顺序。「审批不跨调用复用」由它可证。 */
  readonly decisions: readonly ApprovalOutcome[];
  /** 工具收场后补写执行摘要；失败只返回 unknown，不覆盖真实工具结果。 */
  recordExecution?(
    approval: ApprovalOutcome,
    result: {
      readonly ok: boolean;
      readonly code?: string | undefined;
      readonly exitCode?: number | null | undefined;
    },
  ): Promise<'recorded' | 'unknown' | 'not-required'>;
  /**
   * 本次运行的任务预先批准，没有就是 `undefined`。
   *
   * **闸门对越界类别只携带它，不使用它。** 唯一的例外是 `networkAccess` 那一格：闸门把它
   * 交给审批策略（`prepareApprovalPolicy`），放行时来源记 `task-preapproval`、成因
   * `preapproved`，与人工应答在结构化字段上逐字节可区分——下面那段要守的「`decisions` 里
   * 读得出是谁放的行」因此没有丢（有意修改，裁决见 openspec「按任务放开只读网络取用」design
   * §1.5 / §6.3 第 5 条）。越界类别那条照旧：`authorize()` 照旧产生四态里的原样结局——没有应答
   * 通道就是 `unavailable` / `no-channel`，且照旧归档进 `decisions`。处置发生在
   * **唯一的强制点** `loop/pipeline.ts` 上（design §3.3）。
   *
   * 这个分工不是洁癖：闸门若自己把 `unavailable` 改写成放行，四态就在闸门内部退化成
   * 三态，`decisions` 里再也读不出「当时根本没有人可问」这个事实——而那正是运维
   * 事后唯一能据以判断"这次为什么执行了"的东西。它挂在闸门上只是因为闸门本来就是
   * 从组合根一路传到管线的那个对象，多一条平行的传递路径只会多一处忘了传的机会。
   */
  readonly preapproval: UnattendedPreapproval | undefined;
}

// ── 提问侧 ────────────────────────────────────────────────────────────────

/** 提问的结局。与审批的四态刻意**不**共用一套：两条路径的降级方向相反。 */
export const ASK_OUTCOMES = ['answered', 'unanswered', 'cancelled', 'unavailable'] as const;
export type AskOutcome = (typeof ASK_OUTCOMES)[number];

/**
 * 提问的**成因**。与 `AskOutcome` 分成两条轴，理由同审批侧：
 * 结局回答"拿到回答了没有"，成因回答"为什么没拿到"。
 *
 * 合成一条轴就必须在「超时」与「通道故障」之间二选一——而这两者对模型下一句话的
 * 意义完全不同：**超时意味着用户看见了问题却没回，通道故障意味着用户根本没看见**。
 * 前者可以说"你没回我"，后者只能说"我没能问到你"，说反了就是在向用户撒谎。
 * 结局轴不必跟着分裂：对"该不该动手"而言，这几种都只是同一件事——没拿到确认。
 */
export const ASK_CAUSES = [
  'answered',
  /** 用户答了，但答的是空白——**等同于没给信息**，不得当成"用户说随便"。 */
  'blank',
  /** 提问已送达，用户在时限内没有回答。 */
  'timeout',
  /** 请求没能送达（通道抛错）：用户没有看到这个问题。 */
  'send-failed',
  /** 应答方声明当前环境没有可用的提问通道：这个问题没有送达任何人。 */
  'no-channel',
  /** 用户看到了问题并主动关掉了它。 */
  'cancelled',
  /** 运行被中止，提问随之收场。 */
  'aborted',
] as const;
export type AskCause = (typeof ASK_CAUSES)[number];

export interface AskResult {
  readonly outcome: AskOutcome;
  readonly cause: AskCause;
  readonly value: string | undefined;
  readonly choiceId: string | undefined;
  readonly choiceIds?: readonly string[] | undefined;
}

/**
 * 提问应答通道。`signal` 中止表示发起方不再等这次应答（超时、运行中止或调用方自己撤回）：
 * 应答方据此收回摆出去的卡片并按取消兑现；已经答过的，中止是空操作。时限由发起方定。
 */
export type InputResponder = (
  request: InputRequest,
  context: { readonly signal: AbortSignal | undefined },
) => Promise<{
  readonly outcome: 'answered' | 'cancelled' | 'unavailable';
  readonly value?: string;
  readonly choiceId?: string;
  readonly choiceIds?: readonly string[];
}>;

export type { ApprovalDecision, BoundaryViolation, InputChoice, InputRequest, PermissionRequest };
