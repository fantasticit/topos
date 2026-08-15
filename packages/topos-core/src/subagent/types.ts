/**
 * 子代理：**上下文防火墙**。
 *
 * 判据只有一条——**输入输出比超过十比一才值得**。为并行而并行不划算：子代理没有
 * 主上下文，方向做错的返工比省下的时间更贵。因此本模块的每一处默认值都偏保守：
 * 默认只读、默认静默投递、默认两层深度。
 *
 * 两条架构决策（见 `topos-subagent/proposal.md` 的「状态」节）：
 *
 *  1. **持久记录复用工作项树**（`assignee.kind === 'subagent'` 的项），不造第二棵树。
 *     枚举后代与深度上限因此都从父子链免费得到。
 *  2. **接缝背后默认是进程内的子会话**；"向别处委托"由换 provider 实现，不是第二套机制。
 */
import type { ExpertName } from '../expert/types.js';
import type { WorkId } from '../work/types.js';

/** 子代理实例标识。与工作项标识**同一个值**——子代理就是那条工作项。 */
export type SubagentId = WorkId;

/**
 * 形态。
 *
 * - `one-shot`：干完即止，父代理只收结论；
 * - `continuable`：父代理可以追问，子代理保留自身上下文作答。
 *
 * 分成两种而不是"都可续"：可续意味着子会话要一直留着，而绝大多数子代理是
 * "查一件事、报一个结论"，让它们全都常驻等于把上下文防火墙变成上下文仓库。
 */
export const SUBAGENT_MODES = ['one-shot', 'continuable'] as const;
export type SubagentMode = (typeof SUBAGENT_MODES)[number];

/**
 * 报告投递方式。**缺省静默**。
 *
 * 若干子代理在相近时间完成时，逐个唤醒父代理会把它的上下文冲垮——而那正是
 * 一开始要把它们隔离出去的原因。静默入库的报告在父代理下一次自然读取时可见。
 */
export const REPORT_DELIVERIES = ['silent', 'wake'] as const;
export type ReportDelivery = (typeof REPORT_DELIVERIES)[number];

/** 谁有权中断一个在飞的子代理。 */
export const INTERRUPT_AUTHORITIES = ['parent', 'user'] as const;
export type InterruptAuthority = (typeof INTERRUPT_AUTHORITIES)[number];

export const SUBAGENT_STATUSES = [
  'running',
  /** 正常收尾，有报告。 */
  'completed',
  /** 自己崩了或超预算，有原因。 */
  'failed',
  /** 被有权方掐掉。**与 `failed` 分开**：被叫停不是一次失败。 */
  'interrupted',
] as const;
export type SubagentStatus = (typeof SUBAGENT_STATUSES)[number];

/** 缺省深度上限：父代理 → 子代理 → 孙代理为止。 */
export const DEFAULT_MAX_SUBAGENT_DEPTH = 2;

export interface SubagentSpec {
  readonly id: SubagentId;
  readonly expert: ExpertName;
  readonly mode: SubagentMode;
  /** 交给它的任务。这是它**唯一**的输入——它看不到父代理的历史。 */
  readonly task: string;
  readonly delivery?: ReportDelivery | undefined;
  /** 父工作项标识。缺省即挂在根层。深度由这条链的长度决定。 */
  readonly parentId?: WorkId | undefined;
}

/** 一份报告。**结论，不是过程**——中间上下文按定义不进父代理历史。 */
export interface SubagentReport {
  readonly id: SubagentId;
  readonly status: Exclude<SubagentStatus, 'running'>;
  /** 结论正文。超阈时由溢出策略处理，本层不自己截断。 */
  readonly summary: string;
  /** 完整产出的定位符（若发生过溢出）。 */
  readonly locator?: string | undefined;
  /** 非正常收尾的原因。`completed` 时没有这个字段。 */
  readonly reason?: string | undefined;
  readonly deliveredAt?: number | undefined;
}

/** 在飞的一个子代理。 */
export interface RunningSubagent {
  readonly id: SubagentId;
  readonly expert: ExpertName;
  readonly mode: SubagentMode;
  readonly startedAt: number;
  readonly depth: number;
}

/**
 * 子代理接缝。
 *
 * `start` 背后可以是进程内的子会话，也可以是向别处委托的一轮对话——**调用方分不出，
 * 也不必分**。这正是它是一个接缝而不是一个函数的理由。
 */
export interface SubagentSeam {
  start(spec: SubagentSpec): Promise<RunningSubagent>;
  /** 向可续子代理追问。一次性形态上调用它应当被拒。 */
  ask(id: SubagentId, question: string): Promise<SubagentReport>;
  /** 中断。`by` 决定这次中断是否被允许。 */
  interrupt(id: SubagentId, by: InterruptAuthority, reason?: string): Promise<boolean>;
}

export const SUBAGENT_ERROR_CODES = [
  /** 超出深度上限。 */
  'depth-exceeded',
  /** 没有这个子代理。 */
  'subagent-not-found',
  /** 对一次性形态追问。 */
  'not-continuable',
  /** 中断者无权。 */
  'interrupt-forbidden',
  /** 已经收尾了，不能再操作。 */
  'already-terminal',
] as const;
export type SubagentErrorCode = (typeof SUBAGENT_ERROR_CODES)[number];

export class SubagentError extends Error {
  readonly code: SubagentErrorCode;

  constructor(code: SubagentErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SubagentError';
    this.code = code;
  }
}
