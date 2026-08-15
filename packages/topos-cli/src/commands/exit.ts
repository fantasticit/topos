/**
 * 运行结局 → 退出码（design D6，tasks 5.2 / 5.3）。
 *
 * 这张映射表是**对外契约**，评测脚本靠它判负。两条规矩不可退让：
 *
 *  1. **只有 `ok` 映射到 0。** 「达到最大轮数」是伪成功——过程里没有任何错误，
 *     但任务未必完成。把它并进 0，调用方就永远不知道自己拿到的是半截结果，
 *     而这种错误在评测数据里是**追溯性**的：一个版本报错了，之后所有历史数据都得打问号。
 *  2. **沙箱不可用有专属码。** 它与一般运行错误的处置方式完全不同（前者要装东西、
 *     改部署，后者要看日志），而两者在事件流里的差别**只有一个错误码**——
 *     所以映射必须按码分流，绝不能去匹配错误文案。
 *
 * `truncated` 与 `unknown` 落到 1（运行以错误终止）：D6 的表里没有它们的位置。
 * 这是**明知的近似**——两者都不是成功，落到 1 至少让脚本判负；
 * 落到 0 才是真正的错误。见本包 README「退出码」一节。
 */
import { EXIT_CODES } from '../exit-codes.js';
import type { RunOutcome } from '../render/types.js';

/**
 * 沙箱不可用的错误码。
 *
 * 字面量写在这里而不是从 `@topos/core` 的数组里按下标取：下标是位置，
 * 位置会变。它与协议侧同一个码是**由测试机检的**（见 `test/commands/exit.test.ts`），
 * 那比一个看起来"引用了真相"实则依赖数组顺序的表达式可靠。
 */
export const SANDBOX_UNAVAILABLE_CODE = 'SANDBOX_UNAVAILABLE';

const OUTCOME_EXITS: Readonly<Record<RunOutcome, number>> = {
  ok: EXIT_CODES.OK,
  error: EXIT_CODES.ERROR,
  interrupted: EXIT_CODES.INTERRUPTED,
  'max-turns': EXIT_CODES.MAX_TURNS,
  truncated: EXIT_CODES.ERROR,
  unknown: EXIT_CODES.ERROR,
};

export interface RunResultFacts {
  /** 未收到终态时缺省——**那本身就是一种失败**，不是"还没结束"。 */
  readonly outcome: RunOutcome | undefined;
  readonly errorCode: string | undefined;
}

/**
 * 一次运行的退出码。
 *
 * 沙箱码优先于结局码：一次因为沙箱不可用而失败的运行，结局是 `error`，
 * 但调用方要的是"这台机器上跑不了受限命令"这个更具体的事实。
 */
export function exitCodeOf(facts: RunResultFacts): number {
  if (facts.errorCode === SANDBOX_UNAVAILABLE_CODE) {
    return EXIT_CODES.SANDBOX_UNAVAILABLE;
  }
  if (facts.outcome === undefined) {
    // 连终态都没收到（链路断了、进程被杀）。**绝不报 0**：我们不知道它成没成。
    return EXIT_CODES.ERROR;
  }
  return OUTCOME_EXITS[facts.outcome];
}
