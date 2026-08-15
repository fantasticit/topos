/**
 * 中断键的状态机（design D6、tasks 4.1 / 4.2）。
 *
 * 两条规矩，第二条是被代价逼出来的：
 *
 *  1. **运行中的中断只结束当前这一轮。** 会话与历史保留，输入立刻可用。这与一次性
 *     模式不同——那里中断意味着整个进程收场，而这里收场的只是这一轮。
 *  2. **退出程序要连按两次，且第一次必须给出提示。** 一次误触把整场对话丢掉，
 *     代价太大；而多按一次的代价是一次按键。两者不对称到不需要权衡。
 *
 * 写成纯状态机而不是散在按键回调里，是因为它有**四个入口**（运行中按、空闲时按、
 * 按了别的键、等太久了）而只有一个正确的迁移表。散着写，"第二次按下"到底算不算
 * 连按就会由三处代码各自解释一遍。
 */

/** 提示之后多久算"没有连按"。到点即撤防，下一次按下重新从提示开始。 */
export const ARM_WINDOW_MS = 3_000;

export interface InterruptState {
  /** 上一次按下中断键的时刻。缺省即未处于"再按一次就退"的状态。 */
  readonly armedAt: number | undefined;
}

export const IDLE: InterruptState = { armedAt: undefined };

/** 一次中断键按下之后该发生什么。 */
export type InterruptAction =
  /** 掐掉当前这一轮：发中断帧，等它以「被中止」收尾。**不退出程序**。 */
  | 'abort-turn'
  /** 第一次空闲按下：提示"再按一次退出"。 */
  | 'warn'
  /** 连按第二次：退出程序。 */
  | 'exit';

export interface InterruptDecision {
  readonly state: InterruptState;
  readonly action: InterruptAction;
}

/**
 * 按下中断键。
 *
 * **运行中一律走「掐当前轮」，且不进入待退出状态**：一轮跑得久的时候连按两下
 * 是很自然的动作（第一下没反应就再来一下），若把第二下算成"退出"，
 * 一次正常的中断就会把整场对话带走。
 */
export function pressInterrupt(
  state: InterruptState,
  facts: { readonly running: boolean; readonly now: number },
): InterruptDecision {
  if (facts.running) {
    return { state: IDLE, action: 'abort-turn' };
  }
  const armed = state.armedAt !== undefined && facts.now - state.armedAt <= ARM_WINDOW_MS;
  return armed
    ? { state: IDLE, action: 'exit' }
    : { state: { armedAt: facts.now }, action: 'warn' };
}

/**
 * 按了别的键（或输入了什么）：**撤防**。
 *
 * 中间隔着一句话的两次中断不是"连按"。不撤防的话，十分钟前那次误触会一直候着，
 * 而用户完全不记得自己曾经按过。
 */
export function relaxInterrupt(state: InterruptState): InterruptState {
  return state.armedAt === undefined ? state : IDLE;
}
