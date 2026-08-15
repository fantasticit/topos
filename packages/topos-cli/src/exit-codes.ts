/**
 * 退出码（design D6）。
 *
 * 这张表在这个阶段就落地，而不是等命令面写完，是因为**它是对外契约**：
 * 评测脚本靠码 3 与码 0 的区分来判负，一旦有一个版本把"达到最大轮数"报成 0，
 * 之后所有历史评测数据都得打问号。
 *
 * `MAX_TURNS` 单列的理由与协议把 `max_turns` 从 `ok` 里拆出来完全一致：
 * 轮次预算耗尽是**伪成功**——任务未必完成，但过程里没有任何错误。
 * 把它并进 0，调用方就永远不知道自己拿到的是半截结果。
 */
export const EXIT_CODES = {
  /** 运行正常结束。**只有它表示成功**。 */
  OK: 0,
  /** 运行以错误终止。 */
  ERROR: 1,
  /** 配置或参数错误，**未发起任何模型调用**。 */
  USAGE: 2,
  /** 达到最大轮数：伪成功，不得与 0 混同。 */
  MAX_TURNS: 3,
  /** 被中止（用户按键、信号）。 */
  INTERRUPTED: 4,
  /** 无可用沙箱后端。与一般运行错误区分，因为处置方式完全不同。 */
  SANDBOX_UNAVAILABLE: 5,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

/** 是否表示成功。只有 0。 */
export function isSuccessExit(code: number): boolean {
  return code === EXIT_CODES.OK;
}
