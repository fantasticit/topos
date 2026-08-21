/**
 * **「上一轮对话会莫名结束」**——用户实测原话。
 *
 * 他的真实日志里有 5 个轮次以 `stopped，1 步` 收场且没有 `assistant.message`，
 * 而从日志里**没有任何办法**分辨那是"用户按了停止"还是"模型调用炸了"：
 *
 *  1. 轮次结束的留痕只写 `（${outcome}，${steps} 步）`，把刚算出来的 `cursor.reason`
 *     整个丢了（`loop/turn.ts`）；
 *  2. `run.finished` 那一帧对 `interrupted` 只给一个状态词——**"谁掐的"从来没被捕获过**。
 *     它在中止信号的 `reason` 里，而循环没读过它。
 *
 * 第 2 条尤其要紧：桌面宿主里能掐一次运行的有三样——用户按停止、会话被归档、
 * sidecar 重启（`host-watch.ts` 会自动重连重生，用户看不到进程换过）。
 * **三者在屏幕上长得一模一样，且都是零字**。用户看到的"莫名结束"就是这个。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runAgentLoop } from '@/loop/run';
import type { AgentEvent } from '@/protocol/index';

import { makeLoopFixture, textStep, userInput, type LoopFixture } from './support';

const cleanups: LoopFixture[] = [];

/** 轮询到条件成立。**不睡固定时长**：那在慢机器上是 flaky、在快机器上是白等。 */
async function until<T>(probe: () => Promise<T | undefined>, budgetMs = 10_000): Promise<T> {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error('等到超时：轮次结束的留痕一直没出现');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((one) => one.cleanup()));
});

async function runWith(signal?: AbortSignal): Promise<{
  readonly events: readonly AgentEvent[];
  /** 会话日志里的留痕。**用户的证据就是从这里来的**，事件流里没有它。 */
  readonly notices: readonly string[];
}> {
  const fixture = await makeLoopFixture([textStep('好')]);
  cleanups.push(fixture);
  const events: AgentEvent[] = [];
  await runAgentLoop({
    runId: 'run-1',
    log: fixture.log,
    model: fixture.model,
    modelName: 'test-model',
    tools: [],
    toolContext: fixture.toolContext,
    events: (event) => events.push(event),
    input: userInput('去查一下'),
    ...(signal === undefined ? {} : { signal }),
  });
  const notices = (await fixture.records())
    .filter((record) => record.type === 'session.notice')
    .map((record) => String((record as { message?: string }).message));
  return { events, notices };
}

describe('中止要说得出是谁掐的', () => {
  it('run.finished 带上中止原因，而不是只给一个状态词', async () => {
    const controller = new AbortController();
    controller.abort('用户按了停止');

    const { events } = await runWith(controller.signal);

    const finished = events.find((event) => event.type === 'run.finished');
    expect((finished as { status?: string }).status).toBe('interrupted');
    // 没有这一条，"用户按停"与"sidecar 重启"在线上完全同形。
    expect((finished as { interruptedBy?: string }).interruptedBy).toBe('用户按了停止');
  });

  it('没给原因就不编一个——那时如实地什么都不说', async () => {
    const controller = new AbortController();
    controller.abort();

    const { events } = await runWith(controller.signal);

    const finished = events.find((event) => event.type === 'run.finished');
    expect((finished as { status?: string }).status).toBe('interrupted');
    expect((finished as { interruptedBy?: string }).interruptedBy).toBeUndefined();
  });

  it('正常收尾的那一帧不带这个字段——它只在中止时有意义', async () => {
    const { events } = await runWith();

    const finished = events.find((event) => event.type === 'run.finished');
    expect((finished as { status?: string }).status).toBe('ok');
    expect(Object.hasOwn(finished ?? {}, 'interruptedBy')).toBe(false);
  });
});

describe('轮次结束的留痕要带上原因', () => {
  it('提前终止时那条留痕说得出为什么，而不是只有"stopped，1 步"', async () => {
    /*
     * **跑起来之后再掐**，不是开跑前就掐：后者会被 `runAgentLoop` 的 race 直接接住，
     * 一个轮次都不开，也就没有轮次留痕。用户遇到的是前一种——一轮跑着跑着没了。
     */
    const controller = new AbortController();
    const fixture = await makeLoopFixture([textStep('好')], {
      transport: {
        id: 'aborting',
        // 两条 disable 同一个理由：这个流**一个值都不产出**，开跑即抛。
        // `async *` 只是为了匹配 `stream` 的签名，而 `AsyncIterable<never>` 正是
        // "永远不会有下一项"的类型写法——真塞一个 `yield` 进去反倒是在造假数据。
        // eslint-disable-next-line @typescript-eslint/require-await, require-yield -- 生成器签名要求
        async *stream(): AsyncIterable<never> {
          controller.abort('会话被归档');
          throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        },
      },
    });
    cleanups.push(fixture);

    await runAgentLoop({
      runId: 'run-1',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [],
      toolContext: fixture.toolContext,
      events: () => undefined,
      input: userInput('去查一下'),
      signal: controller.signal,
    });
    /*
     * **轮询，不是读一次**。中止走的是 `Promise.race`——`runAgentLoop` 会在 `runTurns`
     * 还在写那条留痕的时候就返回。读一次的话，机器一忙这条就红，而它红得没有道理
     * （代码是对的，只是读早了）。实测：单独跑绿、全量跑红。
     */
    const notices = await until(async () => {
      const found = (await fixture.records())
        .filter((record) => record.type === 'session.notice')
        .map((record) => String((record as { message?: string }).message));
      return found.some((text) => text.includes('结束')) ? found : undefined;
    });

    // 从日志里分辨不出是 abort 还是模型调用炸了，正是排查卡住的地方。
    expect(
      notices.some((text) => text.includes('会话被归档')),
      JSON.stringify(notices),
    ).toBe(true);
  });
});
