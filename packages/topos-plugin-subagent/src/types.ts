/**
 * 子代理：**上下文防火墙**。
 *
 * 何时派的判据写在 `prompts/66-subagent.md` 里（只写一遍，工具描述不重复）。子代理没有
 * 主上下文，方向做错的返工比省下的时间更贵，因此本模块的每一处默认值都偏保守：
 * 默认只读、只有静默投递、默认两层深度。
 *
 * 两条架构决策（见 `topos-subagent/proposal.md` 的「状态」节）：
 *
 *  1. **持久记录复用工作项树**（派发键为 `SUBAGENT_ASSIGNEE_KIND` 的那些项），不造第二棵树。
 *     枚举后代与深度上限因此都从父子链免费得到。
 *  2. **接缝背后默认是进程内的子会话**；"向别处委托"由换 provider 实现，不是第二套机制。
 */
import type { ExpertName } from '@topos/core';
import type { WorkId } from '@topos/plugin-work';

export { SUBAGENT_ASSIGNEE_KIND, subagentAssignee, subagentParamsOf } from './assignee.js';

/** 子代理实例标识。与工作项标识**同一个值**——子代理就是那条工作项。 */
export type SubagentId = WorkId;

/*
 * 这里从前有一对形态（`one-shot` / `continuable`）与它们的类型。**整个删了。**
 *
 * `continuable` 从来没接上线：产线唯一的启动器（`suite.ts` 的 `launchOne`）返回的对象
 * 没有 `ask` 方法，于是账本那条追问路径必然落到「本进程里没有这个子代理的会话」——
 * 而它就在本进程，只是驱动没实现。两个值唯一的区别是**报的错不一样**。留着它等于让
 * 工具描述对模型撒谎（"它保留着自己的上下文，不必重述背景"）。论证见
 * `openspec/changes/topos-rich-preview-and-agent-conversations/proposal.md` 的「撤销」一节。
 *
 * **今天每一个子代理都是一次性的**，因此这不是"少了一种能力"，是把一个从未存在过的
 * 选择项从模型手上收回。
 */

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

/**
 * 缺省深度上限：父代理 → 子代理为止，子运行手里不带子代理面。
 *
 * 嵌套派发的判定机制已经在（`child.ts` 的 `nestedSubagentConfig`：深度 + 白名单），放开只需
 * 抬这个数；但放开之前有五个前提要先解决，记在
 * `openspec/changes/topos-derived-run-projection` 的「放开嵌套的前提」。
 */
export const DEFAULT_MAX_SUBAGENT_DEPTH = 1;

export interface SubagentSpec {
  readonly id: SubagentId;
  readonly expert: ExpertName;
  /** 交给它的任务。这是它**唯一**的输入——它看不到父代理的历史。 */
  readonly task: string;
  /** 父工作项标识。缺省即挂在根层。深度由这条链的长度决定。 */
  readonly parentId?: WorkId | undefined;
  /**
   * 这一次是**哪一项失败之后的重发**。原样落到工作项的同名字段上。
   *
   * 本模块只负责把它记下来——「原项该改成什么状态」「同一件事最多重发几次」都是
   * 工具面的裁量（`tools/subagent-tools.ts`），账本不替调用方做那个决定。
   */
  readonly retryOf?: WorkId | undefined;
}

/** 一份报告。**结论，不是过程**——中间上下文按定义不进父代理历史。 */
export interface SubagentReport {
  readonly id: SubagentId;
  /**
   * 派它出去时点的那个专家。**与 `SubagentSpec.expert` 是同一个值**，账本收尾时原样带出。
   *
   * 报告是唯一会落进父代理会话日志的那一样东西，专家名不搭这趟车就只活在线上那张卡里
   * ——而帧流跑完就散了，日志里只剩一个随机的子代理标识，"哪个专家用得最多"从此答不出来。
   *
   * 可缺省：`SubagentSeam` 是接缝，换一个实现（向别处委托）可能压根没有"专家"这个
   * 概念。那时**缺席**，而不是编一个默认值——消费者据此报"没记"，不是猜。
   */
  readonly expert?: string | undefined;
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
  /** 中断。`by` 决定这次中断是否被允许。 */
  interrupt(id: SubagentId, by: InterruptAuthority, reason?: string): Promise<boolean>;
}

export const SUBAGENT_ERROR_CODES = [
  /** 超出深度上限。 */
  'depth-exceeded',
  /** 没有这个子代理。 */
  'subagent-not-found',
  /** 中断者无权。 */
  'interrupt-forbidden',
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
