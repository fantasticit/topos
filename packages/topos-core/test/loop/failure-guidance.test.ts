/**
 * **失败预算不再是一道对模型不透明的闸。**
 *
 * 此前模型看到的只是一条条工具错误，不知道有计数器在走，于是"换个写法再试一次"
 * 在每一步的局部看来都划算——直到运行被急停，而此刻它往往一个结论都没交出来。
 *
 * 这组用例钉的是三件事：
 *
 *  1. 过线时**确实往日志里落了一条模型可见的提醒**（落不进日志 = 模型看不见 = 等于没做）；
 *  2. 两档说的是**两件不同的事**，且同一档不重复发；
 *  3. 提醒的正文**逐字在事件里**——D3 那条机检在 `test/session/model-visible.test.ts`，
 *     这里只钉"它确实被生产出来了"。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runAgentLoop } from '@/loop/run';
import {
  FAILURE_GUIDANCE_EVENT,
  FAILURE_GUIDANCE_THRESHOLDS,
  failureGuidanceEvent,
} from '@/session/failure-guidance';
import type { SessionEvent } from '@/session/types';

import { failingTool, makeLoopFixture, toolStep, userInput, type LoopFixture } from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const ALWAYS_CALLS_PROBE = [toolStep([{ callId: 'c1', name: 'Probe', input: { n: 1 } }])];

interface GuidanceRecord {
  readonly text: string;
  readonly used: number;
  readonly limit: number;
  readonly level: number;
}

function guidanceOf(records: readonly SessionEvent[]): GuidanceRecord[] {
  return records
    .filter(
      (record): record is Extract<SessionEvent, { type: 'extension' }> =>
        record.type === 'extension' && record.extType === FAILURE_GUIDANCE_EVENT,
    )
    .map((record) => record.payload as unknown as GuidanceRecord);
}

describe('失败预算过线时向模型注入自救提醒', () => {
  it('过半落一条、四分之三再落一条，而且两条说的不是同一件事', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'command-failed');

    await runAgentLoop({
      runId: 'run-guide',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 20,
      maxToolFailures: 8,
      input: userInput('跑个命令'),
    });

    const guidance = guidanceOf(await fixture.records());

    // 8 次预算：第 4 次过半、第 6 次过四分之三、第 8 次撞满（撞满那次不再发）。
    expect(guidance.map((item) => [item.level, item.used])).toEqual([
      [0, 4],
      [1, 6],
    ]);
    expect(guidance[0]?.text).not.toBe(guidance[1]?.text);
    expect(new Set(guidance.map((item) => item.limit))).toEqual(new Set([8]));
  });

  it('同一档只发一次：第五次、第六次失败不会再重复第一档那条', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'command-failed');

    await runAgentLoop({
      runId: 'run-once',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 20,
      maxToolFailures: 20,
      input: userInput('跑个命令'),
    });

    const levels = guidanceOf(await fixture.records()).map((item) => item.level);

    // 跑满 20 轮撞上轮数上限，期间失败 20 次——两档各一条，一条不多。
    expect(levels).toEqual([0, 1]);
  });

  /*
   * **不计预算的那一类失败一条提醒都不该触发。**
   *
   * 第四类（`invalid-call`）的整个前提是"模型读了结果就能改对"，正是我们希望它多试
   * 几次的地方。因为它认真纠错就冲它喊"你快撞墙了"，与当初决定不给这一类计费的理由
   * 直接冲突。
   */
  it('不计预算的失败一条提醒都不触发', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'no-match');

    await runAgentLoop({
      runId: 'run-invalid',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 8,
      maxToolFailures: 4,
      input: userInput('改个文件'),
    });

    expect(tool.inputs.length).toBe(8);
    expect(guidanceOf(await fixture.records())).toEqual([]);
  });

  /*
   * **提醒必须进模型历史，不能只躺在日志里。**
   *
   * 「模型可见即已记录」这条纪律只管一个方向（模型看见的必须记过），它管不了反方向
   * ——一条记了却投影不出去的事件，日志里看着齐全，而模型一个字都读不到。
   */
  it('落进去的提醒确实到达了模型：下一次请求里逐字带着它的正文', async () => {
    fixture = await makeLoopFixture(ALWAYS_CALLS_PROBE);
    const tool = failingTool('Probe', 'command-failed');

    await runAgentLoop({
      runId: 'run-reaches',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 20,
      maxToolFailures: 8,
      input: userInput('跑个命令'),
    });

    const first = guidanceOf(await fixture.records())[0];
    const sent = JSON.stringify(fixture.transport.requests);

    expect(first).toBeDefined();
    expect(sent).toContain(JSON.stringify(first?.text).slice(1, -1));
  });
});

describe('提醒正文本身', () => {
  it('两档的正文都写着已用多少、上限多少，且带上最近几次的错误码', () => {
    const diagnose = failureGuidanceEvent({
      runId: 'r',
      used: 6,
      limit: 12,
      level: 0,
      recentCodes: ['command-failed', 'timeout'],
    });
    const wrapUp = failureGuidanceEvent({
      runId: 'r',
      used: 9,
      limit: 12,
      level: 1,
      recentCodes: [],
    });

    expect(diagnose.payload.text).toContain('6/12');
    expect(diagnose.payload.text).toContain('command-failed');
    expect(wrapUp.payload.text).toContain('9/12');
    // 没有码可报时那一句整段不出现，不编一句"错误码未知"。
    expect(wrapUp.payload.text).not.toContain('错误码');
  });

  /*
   * 两档各说一件事：前一档要的是**先停下来查**，后一档要的是**把手里的东西交出去**。
   * 断言落在"这两段文本必须不同"而不是具体措辞上——措辞会改，而"两档不是同一句话"
   * 是这个设计的实质。
   */
  it('档位越界时退回最后一档，而不是给出空正文或抛错', () => {
    const beyond = failureGuidanceEvent({
      runId: 'r',
      used: 99,
      limit: 12,
      level: FAILURE_GUIDANCE_THRESHOLDS.length + 5,
      recentCodes: [],
    });

    expect(beyond.payload.text.length).toBeGreaterThan(0);
    // 已用超过上限时剩余次数不许变成负数。
    expect(beyond.payload.text).toContain('剩余 0 次');
  });
});
