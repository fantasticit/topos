/**
 * 需审批的工作项怎么开工：**判定在纯函数里，问与答在这里**。
 *
 * 为什么必须分成两处：`work/tree.ts` 是纯函数模块——同一份入参两次结论逐字相同，整棵树
 * 因此可重放、可校验。审批是异步的，把它塞进去就得在不变量里 await 一个宿主通道，那条
 * 性质当场没了。于是分工是：
 *
 *  - 纯函数强制**留痕**：一个 `needsApproval` 的项，只有停在一条已登记的
 *    `awaiting-approval` 受阻上才进得了进行中。谁都绕不过去，包括本文件。
 *  - 本文件负责**问**：登记审批 → 问宿主 → 只在获准时施加那一次进入进行中。
 *
 * 三条降级方向，与 `security/approval.ts` 同规矩（那里是工具调用的审批，这里是工作项的，
 * 结论一致不是巧合——都是"拿不准一律不放行"）：
 *
 * | 情形 | 结局 | 为什么 |
 * |---|---|---|
 * | 宿主没给应答通道 | `unavailable`，不开工 | **通道缺席不等于放行**，否则「需审批」在没有 UI 的部署里静默失效 |
 * | 通道抛错 | `rejected`，不开工 | 发不出去的审批不得放行 |
 * | 用户否决 / 取消 | 原样带回，不开工 | 取消与否决分开，理由原样交给模型 |
 *
 * 无论哪一种不放行，那条 `awaiting-approval` 的登记都**留在树上**：丢掉它的话，宿主稍后
 * 拿到人工裁决也无从知道该恢复哪一项——这正是受阻原因必须结构化的兑现处。
 */
import type { ApprovalDecision } from '../protocol/requests.js';
import { isApproved } from '../protocol/requests.js';

import { applyWorkOperation, approvalNeededFor, APPROVAL_REQUIRED_CODE } from './tree.js';
import type { WorkApplyResult, WorkId, WorkItem, WorkOperation } from './types.js';

/** 送给宿主的审批请求。**带上标识与标题**：应答方总得知道自己在批什么。 */
export interface WorkApprovalRequest {
  readonly approvalId: string;
  readonly workId: WorkId;
  readonly title: string;
}

export interface WorkApprovalAnswer {
  readonly decision: ApprovalDecision;
  /** 可读理由。宿主不给就用缺省的那句，**不能没有**——见 `WorkApprovalVerdict.reason`。 */
  readonly reason?: string | undefined;
}

export type WorkApprovalResponder = (request: WorkApprovalRequest) => Promise<WorkApprovalAnswer>;

export interface WorkApprovalVerdict {
  readonly approvalId: string;
  readonly decision: ApprovalDecision;
  /**
   * 为什么没开工（或开了工）。**一定是非空的**：不放行时这句话会原样进模型的上下文，
   * 空着的话模型只知道"没批"，不知道该改做什么，于是只会对同一项原地重试。
   */
  readonly reason: string;
}

export interface StartWorkOptions {
  /** 宿主的审批应答通道。**不给即不放行**，而不是默认放行。 */
  readonly approve?: WorkApprovalResponder | undefined;
  /** 审批标识的来源，注入以便测试确定复现。 */
  readonly ids?: (() => string) | undefined;
}

export interface StartWorkOutcome {
  /**
   * 施加的结果。**不放行时它多半仍是 `ok`**——因为"登记了一次待审批"这件事确实发生了，
   * 调用方要把这份集合落盘，否则那条审批就没人记得。开没开工看 `started`，不看 `ok`。
   */
  readonly result: WorkApplyResult;
  /** 这一项最终有没有进入进行中。不让调用方自己去猜。 */
  readonly started: boolean;
  /** 走过审批才有；本来就不需要审批时为 `undefined`。 */
  readonly approval: WorkApprovalVerdict | undefined;
}

const DEFAULT_REASONS: Record<ApprovalDecision, string> = {
  'allowed-once': '用户允许本次执行。',
  rejected: '用户拒绝了这一步。请换一种做法，或向用户说明为什么必须如此。',
  cancelled: '用户取消了本次审批，这一步未执行。',
  unavailable:
    '当前环境没有可用的审批应答通道，这一步标记为需审批因而未执行。' +
    '该项已登记为等待审批，取得裁决后可据 approvalId 恢复它。',
};

const SEND_FAILED: WorkApprovalAnswer = {
  decision: 'rejected',
  reason: '审批请求未能送达（应答通道故障），按不允许处理：发不出去的审批不得放行。',
};

/**
 * 缺省的审批标识来源。
 *
 * 掺进时刻是因为这个标识要跨进程活着：宿主可能在下一次启动才把裁决送回来，而一个纯计数器
 * 重启后会从头再来，于是新一轮的 `ap-1` 会认领上一轮那条待审批。不用 `node:crypto`——
 * 与工作项标识同规矩，本包不为生成标识引入运行时依赖。
 */
let counter = 0;
function defaultId(): string {
  counter += 1;
  return `wa-${Date.now().toString(36)}-${counter}`;
}

async function ask(
  responder: WorkApprovalResponder,
  request: WorkApprovalRequest,
): Promise<WorkApprovalAnswer> {
  try {
    return await responder(request);
  } catch {
    // 通道抛错与用户否决在结局上一致（都不放行），但成因不同，理由分开写：
    // 告诉模型"用户拒绝了"而实际上用户根本没看见，那是在向它撒谎。
    return SEND_FAILED;
  }
}

function verdictOf(approvalId: string, answer: WorkApprovalAnswer): WorkApprovalVerdict {
  return {
    approvalId,
    decision: answer.decision,
    reason: answer.reason ?? DEFAULT_REASONS[answer.decision],
  };
}

function startedOutcome(result: WorkApplyResult, approval?: WorkApprovalVerdict): StartWorkOutcome {
  return { result, started: result.ok, approval };
}

/**
 * 把一项推进"进行中"，需审批的先走一遍审批。
 *
 * 顺序是**先干跑一次**再决定要不要打扰用户：这一步若注定要被别的不变量拒掉（同层已有人在
 * 跑、必经前驱没完成），弹一次注定白问的审批，代价是用户的一次打断**加上**一条挂在树上
 * 没人认领的待审批。干跑用的是同一个 `applyWorkOperation`，因此这里不可能与不变量漂移。
 */
export async function startWorkItem(
  items: readonly WorkItem[],
  id: WorkId,
  options: StartWorkOptions = {},
): Promise<StartWorkOutcome> {
  const startOp: WorkOperation = { kind: 'update', id, status: 'in_progress' };
  const dry = applyWorkOperation(items, startOp);
  if (dry.ok || dry.code !== APPROVAL_REQUIRED_CODE) {
    // 通过（本来就不需要审批）或被别的不变量拒掉，两种情况都不经审批。
    return startedOutcome(dry);
  }

  const need = approvalNeededFor(items, startOp);
  if (need === undefined) {
    // 判定与施加漂移了。**不吞掉**：静默放行等于这条约束不存在，静默失败又查不出原因。
    return startedOutcome(dry);
  }

  const approvalId = (options.ids ?? defaultId)();
  const registered = applyWorkOperation(items, {
    kind: 'update',
    id,
    status: 'blocked',
    blockReason: { kind: 'awaiting-approval', approvalId },
  });
  if (!registered.ok) {
    return startedOutcome(registered);
  }

  const answer =
    options.approve === undefined
      ? { decision: 'unavailable' as const }
      : await ask(options.approve, { approvalId, workId: need.workId, title: need.title });
  const verdict = verdictOf(approvalId, answer);
  if (!isApproved(verdict.decision)) {
    // 登记原样留在树上：这一项在等哪次审批，事后查得出、恢复得了。
    return { result: registered, started: false, approval: verdict };
  }
  return startedOutcome(applyWorkOperation(registered.items, startOp), verdict);
}
