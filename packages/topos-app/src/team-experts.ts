import type { GuiRow } from './transcript-model.js';

/** 看板上的一位专家。**来自转录里的子代理行**，不另立一份状态。 */
export interface DispatchedExpert {
  /** 子代理标识（去掉行前缀）。 */
  readonly id: string;
  /** 专家名。`subagent.started` 给的那个。 */
  readonly expert: string;
  /** 交给它的任务；收尾之后这里是它的结论摘要（投影就是这么覆盖的）。 */
  readonly task: string;
  readonly status: string;
}

const ROW_PREFIX = 'subagent-';

/**
 * 派出去的专家们。
 *
 * 为什么从转录行取而不另外拉一份：子代理的起、状态、报告三种事件已经在投影里
 * 合成了行（`applySubagent`），再拉一次就有了两份可能不一致的真相——而它们
 * 会在同一屏上并排显示。
 */
export function expertsOf(rows: readonly GuiRow[]): readonly DispatchedExpert[] {
  return rows
    .filter((row) => row.kind === 'subagent')
    .map((row) => ({
      id: row.id.startsWith(ROW_PREFIX) ? row.id.slice(ROW_PREFIX.length) : row.id,
      expert: row.name ?? '',
      task: row.preview ?? '',
      status: row.status ?? 'running',
    }));
}
