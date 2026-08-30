/**
 * 权限审批闸门（design D6 / D7）。
 *
 * 它只回答一个问题：**这次工具调用可不可以执行**。四种结局、成因单列，
 * 而所有"拿不准"的情形一律落在不放行那一侧：
 *
 * | 情形 | 结局 | 为什么 |
 * |---|---|---|
 * | 没穿越边界 | `allowed-once` / `not-required` | 本就无需过问 |
 * | 用户同意 | `allowed-once` / `answered` | —— |
 * | 用户否决 | `rejected` / `answered` | —— |
 * | 用户取消 | `cancelled` / `answered` | 与否决分开：取消常常只是关掉了弹窗 |
 * | 没有应答通道 | `unavailable` / `no-channel` | **不是拒绝**，调用方可另行处置 |
 * | 超时 | `rejected` / `timeout` | 无人应答绝不等于默许 |
 * | 通道抛错 | `rejected` / `send-failed` | 请求发不出去时**不得**宽容放行 |
 * | 运行被中止 | `cancelled` / `aborted` | 中止不是否决 |
 * | 应答串台 | `rejected` / `mismatched` | 一个对不上号的"同意"比没有审批更危险 |
 *
 * 「超时判拒绝」与「通道故障判拒绝」看起来都能用 `unavailable` 表达，但**不能**：
 * `unavailable` 的语义是"没有可用通道"，宿主完全可能对它采取比拒绝宽松的策略
 * （例如在受信 CI 里按配置放行）。通道存在却答不上来时给出 `unavailable`，
 * 等于把那条宽松策略偷偷接到了一个失败的通道上。
 *
 * **上表是闸门产生的全部结局，本 change 一格都没动。** 「无人值守时按预批准放行」
 * 这件事发生在闸门**之外**（{@link applyPreapproval}，成因 `preapproved`），
 * 而它的判据正是上面这段话的直接推论：只在 `unavailable` **且** `no-channel` 上成立。
 */
import { CONFINED_SANDBOX_MODES, type ConfinedSandboxMode } from '../exec/sandbox.js';
import {
  BOUNDARY_VIOLATION_KINDS,
  type ApprovalDecision,
  type BoundaryViolationKind,
  type PermissionRequest,
} from '../protocol/requests.js';

import { defaultTimeoutSeam, settleWithin, type TimeoutSeam } from './deadline.js';
import type {
  ApprovalCause,
  ApprovalContext,
  ApprovalGate,
  ApprovalOutcome,
  ApprovalSubject,
  UnattendedPreapproval,
  BoundaryGuard,
  PermissionAnswer,
  PermissionResponder,
} from './types.js';

/** 五分钟。够人从别的窗口切回来，又不至于让一次无人值守的运行挂到天亮。 */
export const DEFAULT_APPROVAL_TIMEOUT_MS = 300_000;

/**
 * **预批准永不放行的边界类别。**
 *
 * `delete.bulk` 在这里，因为它是那条攻击链上唯一还会说话的闸（design §3.1）：
 * `workspace-write` 下写文件本来就不触发审批，`rm -rf ~/Documents` 之所以还会被问一句，
 * 全靠 `boundary.ts` 把批量删除单列出来。把它交给一份可配置的清单，等于把这条链的
 * 最后一环也交出去。
 *
 * **它不是"缺省不放行"，是"配了也不放行"**：`parseUnattendedPreapproval` 见到它整份拒，
 * `applyPreapproval` 再拒一次。两层的分工很具体——第一层挡的是手改的 JSON，
 * 第二层挡的是绕开解析层直接造出来的对象。
 */
export const NEVER_PREAPPROVABLE_VIOLATION_KINDS: readonly BoundaryViolationKind[] = Object.freeze([
  'delete.bulk',
]);

export const PREAPPROVAL_ERROR_CODES = [
  /** 沙箱档不在 `CONFINED_SANDBOX_MODES` 里（含 `danger-full-access`、未知值、缺失）。 */
  'INVALID_PREAPPROVED_MODE',
  /** 放行类别不是已知的边界类别，或落在永不放行的名单里。 */
  'INVALID_ALLOWED_VIOLATION',
  /** 整份文档的形状就不对：不是对象、类别不是数组。 */
  'MALFORMED_PREAPPROVAL',
] as const;
export type PreapprovalErrorCode = (typeof PREAPPROVAL_ERROR_CODES)[number];

/**
 * 预批准文档解析失败。
 *
 * 单开一个错误类型，是为了让宿主分得清「这条任务的配置有误」与「这次运行出故障了」：
 * 前者要把任务停下来并告诉用户去改，后者该重试。混成一个 `Error` 之后，
 * 唯一的区分手段是匹配错误文案。
 *
 * ## 这几条消息为什么只说「发生了什么 / 为什么」，不说「下一步」
 *
 * `rules/user-facing-copy.md` 要的三段式里，第三段必须**指向界面上真实存在的位置**——
 * 而 core 是领域无关的地基，它不知道自己此刻长在哪个宿主里。这三句从前把用户指向
 * 一个**宿主专有的配置页面**：有界面的那个宿主上它是真的，`@topos/cli` 上根本没有它，
 * **同一句话对两个组合根里的一个是错的**。其中一句还更糟——它让用户去重新选择
 * 「预先批准的操作类别」，而那一格在任何界面上都不存在（`allowedViolations` 今天
 * 恒为空表，见宿主侧构造这份预批准的 `preapprovalOf`），
 * 正是本规则明禁的"指向一个不存在的动作"。
 *
 * 因此分工是：**core 说事实，宿主拼下一步**。第三段由唯一那个既显示这句话、又认识
 * 自己界面的地方补上（宿主侧的 `PREAPPROVAL_REMEDY`）。
 *
 * **没有为这三句话新造接缝**，代价与收益不成比例：调用方全仓只有一个
 * （`topos-host` 的 `preapprovalOf`），能显示它的宿主也只有一个，一个只有一份提供方、
 * 且提供方永远不会缺席的接缝买不到任何可替换性，只会多一层没人换过的间接
 * ——而本仓的规矩是「Wire 未完成不算完成」，不是「先把架子搭上」。真出现第二个
 * 有界面的宿主时，{@link PreapprovalErrorCode} 这一格已经足够它自己映射一份，
 * 那时再谈接缝。
 */
export class PreapprovalError extends Error {
  readonly code: PreapprovalErrorCode;

  constructor(code: PreapprovalErrorCode, message: string) {
    super(message);
    this.name = 'PreapprovalError';
    this.code = code;
  }
}

export function isPreapprovalError(value: unknown, code?: PreapprovalErrorCode): boolean {
  return value instanceof PreapprovalError && (code === undefined || value.code === code);
}

function parseMode(raw: Record<string, unknown>): ConfinedSandboxMode {
  const value = raw['approvedMode'];
  const found = CONFINED_SANDBOX_MODES.find((mode) => mode === value);
  if (found === undefined) {
    throw new PreapprovalError(
      'INVALID_PREAPPROVED_MODE',
      `「执行权限」只能取 ${CONFINED_SANDBOX_MODES.join(' 或 ')}，收到：${JSON.stringify(value)}。` +
        '完全访问必须由用户当场批准，无人值守的任务不得预先获得它，因此本次不予采信。',
    );
  }
  return found;
}

function parseViolations(raw: Record<string, unknown>): readonly BoundaryViolationKind[] {
  const value = raw['allowedViolations'];
  if (!Array.isArray(value)) {
    throw new PreapprovalError(
      'MALFORMED_PREAPPROVAL',
      `「执行权限」中的操作类别必须是一个列表，收到：${JSON.stringify(value)}。`,
    );
  }
  return Object.freeze(value.map(parseViolationKind));
}

function parseViolationKind(value: unknown): BoundaryViolationKind {
  const found = BOUNDARY_VIOLATION_KINDS.find((kind) => kind === value);
  if (found === undefined) {
    throw new PreapprovalError(
      'INVALID_ALLOWED_VIOLATION',
      `${JSON.stringify(value)} 不是一种已知的操作类别。` +
        '该任务的「执行权限」配置含有无法识别的项，已整份拒绝。',
    );
  }
  if (NEVER_PREAPPROVABLE_VIOLATION_KINDS.includes(found)) {
    throw new PreapprovalError(
      'INVALID_ALLOWED_VIOLATION',
      '批量删除无法通过「执行权限」提前放行，必须由用户当场确认。' +
        '该任务的「执行权限」配置含有这一项，已整份拒绝。',
    );
  }
  return found;
}

/**
 * 把一份**来路不明的**预批准文档解析成值对象；任何拿不准都当场抛错。
 *
 * ## 为什么闸门在解析层而不是在使用处
 *
 * `exec/sandbox.ts` 的 `isUnrestricted` 下，调用方走**显式分支直接启动原命令行、
 * 根本不进接缝**——`assertConfinedPolicy` 沿途一次都不会响。也就是说一份写着
 * `danger-full-access` 的任务文档，在运行期不会撞上任何一道断言，它只是安静地
 * 以完全访问跑起来。唯一还来得及说话的地方，就是把 JSON 变成对象的这一刻。
 *
 * ## fail-closed，未知值也拒
 *
 * 不做"认不出就当没配"的兜底：那会让一次手滑（`workspace_write` 少了个连字符）
 * 悄悄降级成部署默认，而用户在界面上看到的仍然是自己选的那一档。
 *
 * ## 「只能由本函数造出来」是**纪律，不是类型保证**
 *
 * `security/types.ts` 在 {@link UnattendedPreapproval} 上写着「只能由
 * `parseUnattendedPreapproval` 造出来」。**那句话描述的是本仓此刻的调用点，不是编译器
 * 拦得住的事**：那个类型是一个普通 interface，没有品牌字段，因此任何一个形状对得上的
 * 对象字面量都能原样赋值进去，一句 `as` 都不用写。实测的现场就在仓里——
 * `topos-host/test/automation/preapproval-wire.test.ts:281` 直接写了
 * `{ approvedMode: 'workspace-write', allowedViolations: [] }` 喂进去，编译与运行都过。
 *
 * 把它读成类型保证是有代价的：本函数的三道闸（拒 `danger-full-access`、拒未知类别、
 * 拒 `delete.bulk`）**只在走这条路时成立**，而"绕过去了"这件事沿途一个断言都不会响。
 *
 * 今天生产侧的构造点只有一个，且它走这条路（`@topos/host` 的
 * `automation/dispatch.ts` 的 `preapprovalOf`）。要把纪律换成保证，得给这个类型加一个
 * `unique symbol` 品牌、并让本函数成为唯一的生产者——**代价落在类型定义与既有用例上，
 * 不在本函数里**，因此没在这一轮做，如实记在对应变更单的「已知口子」里。
 *
 * （这里刻意不写那份变更单的路径：本层有一条跳闸用例扫「五项能力的命名指纹」，
 * 而那个目录名正好命中它。少一行路径，比为一句注释放宽那道闸划算。）
 */
export function parseUnattendedPreapproval(raw: unknown): UnattendedPreapproval {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new PreapprovalError(
      'MALFORMED_PREAPPROVAL',
      `「执行权限」的配置必须是一个对象，收到：${JSON.stringify(raw)}。`,
    );
  }
  const record = raw as Record<string, unknown>;
  return Object.freeze({
    approvedMode: parseMode(record),
    allowedViolations: parseViolations(record),
  });
}

/**
 * 五种边界类别**各自的中文说法**。
 *
 * `BoundaryViolationKind` 的取值（`path.outside` / `network.egress` / …）是协议里的键：
 * 界面靠它渲染、宿主靠它选策略，而**它一个字都不该出现在人读的句子里**
 * （`rules/user-facing-copy.md` 第一条禁令）。放行那句话从前直接把键拼了进去，
 * 用户读到的是「（操作类别：path.outside）」。
 *
 * 键本身没有丢：它在 `ApprovalOutcome.violation.kind` 这个**结构化字段**上，审计与界面
 * 读的是那一格。这里给的是同一件事的人话面。
 *
 * `Record` 而不是 `Partial<Record>`：漏掉任何一个键，编译当场不过——一个漏网的键
 * 在运行期的形态是 `undefined` 拼进句子，而那正是这次要修的东西。
 */
const VIOLATION_LABELS: Readonly<Record<BoundaryViolationKind, string>> = {
  'path.outside': '访问工作区以外的路径',
  'network.egress': '访问外部网络',
  'delete.bulk': '批量删除文件',
  'host.tool': '调用宿主提供的工具',
  quota: '超出配额限制',
};

/** 这条边界能不能由预批准放行。两条都要成立，且第二条不受配置摆布。 */
function isPreapprovable(kind: BoundaryViolationKind, preapproval: UnattendedPreapproval): boolean {
  return (
    preapproval.allowedViolations.includes(kind) &&
    !NEVER_PREAPPROVABLE_VIOLATION_KINDS.includes(kind)
  );
}

/**
 * 把预批准策略叠到一次审批结局上——**唯一把 `unavailable` 变成放行的地方**。
 *
 * ## 判据键在 `decision` **与** `cause` 两件事上，缺一不可
 *
 * `PermissionAnswer` 的映射表里含 `unavailable` 一项，也就是说一个**活着的**应答方
 * 也能回 `unavailable`（成因是 `answered`）。只看 `decision` 就会把这条宽松策略接到
 * 一条活着的通道上——那正是本文件头明文禁止的事：
 *
 * > 通道存在却答不上来时给出 `unavailable`，等于把那条宽松策略偷偷接到了一个失败的通道上。
 *
 * 于是 `timeout` / `send-failed` / `mismatched` 一条都不放行：它们的 `decision` 本就是
 * `rejected`，而即便有人日后把其中某条改判成 `unavailable`，成因这一半仍然拦得住。
 *
 * ## 它不改闸门的账本
 *
 * 返回的是一个**新对象**；闸门 `decisions` 里那条仍然是 `unavailable` / `no-channel`。
 * 两条记录靠同一个 `approvalId` 串起来，于是审计既读得出「当时没有人可问」，
 * 也读得出「随后按预批准放行了」。四态一个都没少，变的只是拿到它之后怎么办。
 */
export function applyPreapproval(
  outcome: ApprovalOutcome,
  preapproval: UnattendedPreapproval | undefined,
): ApprovalOutcome {
  if (preapproval === undefined) {
    return outcome;
  }
  if (outcome.decision !== 'unavailable' || outcome.cause !== 'no-channel') {
    return outcome;
  }
  const violation = outcome.violation;
  if (violation === undefined || !isPreapprovable(violation.kind, preapproval)) {
    return outcome;
  }
  return {
    ...outcome,
    decision: 'allowed-once',
    cause: 'preapproved',
    reason:
      '本次运行没有可用的授权通道，已按该自动化任务的「执行权限」放行该操作' +
      `（操作类别：${VIOLATION_LABELS[violation.kind]}）。`,
  };
}

export interface ApprovalGateOptions {
  /** 边界判定器。不给即没有任何调用需要审批（见 `BoundaryGuard` 的说明）。 */
  readonly guard?: BoundaryGuard | undefined;
  /**
   * 本次运行的任务预先批准。**闸门只携带它，不使用它**——见 `ApprovalGate.preapproval`。
   */
  readonly preapproval?: UnattendedPreapproval | undefined;
  /** 宿主的权限应答通道。**不给即结局为「不可用」**，而不是「拒绝」。 */
  readonly permission?: PermissionResponder | undefined;
  /** `<= 0` 表示不设超时。缺省 `DEFAULT_APPROVAL_TIMEOUT_MS`。 */
  readonly timeoutMs?: number | undefined;
  readonly timer?: TimeoutSeam | undefined;
  readonly signal?: AbortSignal | undefined;
  /** 审批标识的来源，注入以便测试确定复现。 */
  readonly ids?: (() => string) | undefined;
}

/** 冻结到底。冻结的是**克隆**，因此调用方之后怎么改原对象都影响不到它。 */
function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  for (const nested of Object.values(value as Record<string, unknown>)) {
    deepFreeze(nested);
  }
  return Object.freeze(value);
}

/**
 * 参数快照。
 *
 * 克隆失败（入参里有函数、句柄之类不可结构化克隆的东西）时退回**原地冻结**：
 * 拿不到独立副本也好过让审批面前的参数保持可写。这一步不抛错——一次因为
 * 参数形状古怪而失败的审批，会把"审批"变成"某些调用不受审批约束"。
 */
function snapshotInput(input: unknown): unknown {
  if (input === null || typeof input !== 'object') {
    return input;
  }
  try {
    return deepFreeze(structuredClone(input));
  } catch {
    return deepFreeze(input);
  }
}

interface Verdict {
  readonly decision: ApprovalDecision;
  readonly cause: ApprovalCause;
  readonly reason: string;
}

const TIMED_OUT: Verdict = {
  decision: 'rejected',
  cause: 'timeout',
  reason: '权限审批在时限内没有得到应答，按拒绝处理：无人应答不等于默许。',
};

const SEND_FAILED: Verdict = {
  decision: 'rejected',
  cause: 'send-failed',
  reason: '权限审批请求未能送达（应答通道故障），按拒绝处理：发不出去的审批不得放行。',
};

const ABORTED: Verdict = {
  decision: 'cancelled',
  cause: 'aborted',
  reason: '运行已被中止，本次权限审批随之取消，被审批的操作未执行。',
};

const NO_CHANNEL: Verdict = {
  decision: 'unavailable',
  cause: 'no-channel',
  reason:
    '当前环境没有可用的权限应答通道，本次调用未获授权因而未执行。' +
    '这不是「用户拒绝」：调用方可以对二者采取不同策略。',
};

const MISMATCHED: Verdict = {
  decision: 'rejected',
  cause: 'mismatched',
  reason: '收到的应答绑定的是另一次审批，按拒绝处理：对不上号的同意不予采信。',
};

/** 用户确实答了话时的裁决。取消与拒绝分开——取消常常只是关掉了弹窗。 */
function answeredVerdict(answer: PermissionAnswer): Verdict {
  const reason =
    answer.reason ??
    {
      'allowed-once': '用户本次允许该操作。',
      rejected: '用户拒绝了该操作。请换一种不触碰该边界的做法，或向用户说明为什么必须如此。',
      cancelled: '用户取消了本次审批，该操作未执行。',
      unavailable: '应答方声明没有可用的应答通道。',
    }[answer.decision];
  return { decision: answer.decision, cause: 'answered', reason };
}

function outcomeOf(
  context: ApprovalContext,
  verdict: Verdict,
  violation: ApprovalOutcome['violation'],
): ApprovalOutcome {
  return {
    approvalId: context.approvalId,
    callId: context.callId,
    toolName: context.toolName,
    decision: verdict.decision,
    cause: verdict.cause,
    input: context.input,
    reason: verdict.reason,
    violation,
  };
}

export function createApprovalGate(options: ApprovalGateOptions = {}): ApprovalGate {
  const decisions: ApprovalOutcome[] = [];
  const timer = options.timer ?? defaultTimeoutSeam;
  const timeoutMs = options.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS;
  let counter = 0;
  const nextId = options.ids ?? ((): string => `approval-${(counter += 1)}`);

  const ask = async (
    responder: PermissionResponder,
    request: PermissionRequest,
    context: ApprovalContext,
  ): Promise<Verdict> => {
    const settled = await settleWithin(async () => responder(request, context), {
      timeoutMs,
      timer,
      signal: options.signal,
    });
    if (settled.reason === 'timeout') {
      return TIMED_OUT;
    }
    if (settled.reason === 'aborted') {
      return ABORTED;
    }
    if (settled.reason === 'failed' || settled.value === undefined) {
      return SEND_FAILED;
    }
    const answer = settled.value;
    if (answer.approvalId !== undefined && answer.approvalId !== context.approvalId) {
      return MISMATCHED;
    }
    return answeredVerdict(answer);
  };

  return {
    decisions,
    preapproval: options.preapproval,

    async authorize(subject: ApprovalSubject): Promise<ApprovalOutcome> {
      // 每次调用都**新起一个审批标识**：审批绑定的是这一次调用，不是"这个工具"。
      // 同一工具再次触及同一边界要重新问，除非宿主自己在 responder 里记住了策略。
      const context: ApprovalContext = {
        approvalId: nextId(),
        callId: subject.callId,
        toolName: subject.toolName,
        input: snapshotInput(subject.input),
        signal: options.signal,
      };
      const violation = options.guard?.(subject);

      if (violation === undefined) {
        const outcome = outcomeOf(
          context,
          {
            decision: 'allowed-once',
            cause: 'not-required',
            reason: '本次调用未穿越需要审批的边界。',
          },
          undefined,
        );
        decisions.push(outcome);
        return outcome;
      }

      const responder = options.permission;
      const verdict =
        responder === undefined
          ? NO_CHANNEL
          : await ask(
              responder,
              { type: 'permission', violation, callId: subject.callId, toolName: subject.toolName },
              context,
            );
      const outcome = outcomeOf(context, verdict, violation);
      decisions.push(outcome);
      return outcome;
    },
  };
}
