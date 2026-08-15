/**
 * 中断键的状态机（tasks 4.1 / 4.2，design D6）。
 *
 * 两条规矩各有一条相反的失败形态，而它们的代价极不对称：
 *
 *  - 运行中按下却退出了程序 → **一次中断把整场对话带走**；
 *  - 空闲时按一下就退出 → **一次误触把整场对话带走**。
 *
 * 所以这里的断言全都是"**不会**发生什么"：不许因为一次按下就退出，
 * 不许因为运行中连按两下就退出。
 */
import { describe, expect, it } from 'vitest';

import { ARM_WINDOW_MS, IDLE, pressInterrupt, relaxInterrupt } from '@/repl/interrupt.js';

const T0 = 1_700_000_000_000;

describe('运行中：只掐当前轮', () => {
  it('一按就中止这一轮，且不是退出', () => {
    const decision = pressInterrupt(IDLE, { running: true, now: T0 });

    expect(decision.action).toBe('abort-turn');
  });

  it('跑得久时连按两下也只是中止——第一下没反应就再来一下，是很自然的动作', () => {
    const first = pressInterrupt(IDLE, { running: true, now: T0 });
    const second = pressInterrupt(first.state, { running: true, now: T0 + 100 });

    expect([first.action, second.action]).toEqual(['abort-turn', 'abort-turn']);
  });

  it('中止之后立刻再按（这时已经不在跑了）只是提示，不是退出', () => {
    const aborted = pressInterrupt(IDLE, { running: true, now: T0 });
    const next = pressInterrupt(aborted.state, { running: false, now: T0 + 10 });

    expect(next.action).toBe('warn');
  });
});

describe('空闲时：连按两次才退出', () => {
  it('第一次只提示', () => {
    expect(pressInterrupt(IDLE, { running: false, now: T0 }).action).toBe('warn');
  });

  it('紧接着的第二次才退出', () => {
    const first = pressInterrupt(IDLE, { running: false, now: T0 });
    const second = pressInterrupt(first.state, { running: false, now: T0 + 200 });

    expect(second.action).toBe('exit');
  });

  it('隔太久的第二次不算连按——十分钟前那次误触不该一直候着', () => {
    const first = pressInterrupt(IDLE, { running: false, now: T0 });
    const late = pressInterrupt(first.state, { running: false, now: T0 + ARM_WINDOW_MS + 1 });

    expect(late.action).toBe('warn');
  });

  it('中间按了别的键就撤防：隔着一句话的两次中断不是连按', () => {
    const first = pressInterrupt(IDLE, { running: false, now: T0 });
    const relaxed = relaxInterrupt(first.state);
    const second = pressInterrupt(relaxed, { running: false, now: T0 + 100 });

    expect(second.action).toBe('warn');
  });

  it('撤防对没有布防的状态是恒等——它不该凭空造出新对象', () => {
    expect(relaxInterrupt(IDLE)).toBe(IDLE);
  });

  it('退出之后状态回到空闲：没有"退了还留着一半状态"这种东西', () => {
    const first = pressInterrupt(IDLE, { running: false, now: T0 });
    const second = pressInterrupt(first.state, { running: false, now: T0 + 10 });

    expect(second.state).toEqual(IDLE);
  });
});
