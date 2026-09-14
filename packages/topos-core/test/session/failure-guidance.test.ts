/**
 * 自救提醒的**正文本身**（纯函数那一半）。
 *
 * 循环什么时候发它、发几条，在 `test/loop/failure-guidance.test.ts`；这里只管
 * "发出来的那段话说了什么"。分文件是因为被测的源文件分属两处
 * （`src/session/failure-guidance.ts` 与 `src/loop/step.ts`），而测试目录镜像 `src/`。
 *
 * **断的不是措辞。** 措辞随时会改，断它等于把用例变成文案的复印件（本仓还有一条
 * `topos/no-presentation-assertion` 盯着这种写法）。这里断的是三件不随措辞变的事：
 * 数字进得去、两档说的不是同一件事、越界不塌。
 */
import { describe, expect, it } from 'vitest';

import {
  FAILURE_GUIDANCE_THRESHOLDS,
  failureGuidanceEvent,
  projectFailureGuidance,
} from '@/session/failure-guidance';

describe('提醒正文', () => {
  it('写着已用多少、上限多少，并带上最近几次的错误码', () => {
    const event = failureGuidanceEvent({
      runId: 'r',
      used: 6,
      limit: 12,
      level: 0,
      budget: 'tool',
      recentCodes: ['command-failed', 'timeout'],
    });

    expect(event.payload.text).toContain('6/12');
    expect(event.payload.text).toContain('command-failed');
  });

  it('没有码可报时那一句整段不出现，不编一句「错误码未知」', () => {
    const event = failureGuidanceEvent({
      runId: 'r',
      used: 9,
      limit: 12,
      level: 1,
      budget: 'tool',
      recentCodes: [],
    });

    expect(event.payload.text).toContain('9/12');
    expect(event.payload.text).not.toContain('错误码');
  });

  /*
   * **两档要求的动作相反**：前一档是"先停下来查"，后一档是"把手里的东西交出去"。
   *
   * 断言落在"这两段文本必须不同"而不是具体措辞上——一档说不完两件事，
   * 而"两档不是同一句话"正是这个设计的实质。
   */
  it('两档说的不是同一件事', () => {
    const shared = { runId: 'r', used: 6, limit: 12, budget: 'tool', recentCodes: [] } as const;

    const diagnose = failureGuidanceEvent({ ...shared, level: 0 });
    const wrapUp = failureGuidanceEvent({ ...shared, level: 1 });

    expect(diagnose.payload.text).not.toBe(wrapUp.payload.text);
  });

  /*
   * **两份预算告急时该做的事不同**（换路 vs 给更长的墙钟），因此正文不许是同一句话。
   * 这一条是独立评审逼出来的：`guide()` 原本只盯主预算，一次纯超时的运行到死收不到
   * 一个字——而那时就算收到了，说的也会是另一份预算的事。
   */
  it('两份预算的抬头不是同一句话', () => {
    const shared = { runId: 'r', used: 6, limit: 12, level: 0, recentCodes: [] } as const;

    const tool = failureGuidanceEvent({ ...shared, budget: 'tool' });
    const retryable = failureGuidanceEvent({ ...shared, budget: 'retryable' });

    expect(tool.payload.text).not.toBe(retryable.payload.text);
  });

  it('档位越界时退回最后一档，且剩余次数不会变成负数', () => {
    const beyond = failureGuidanceEvent({
      runId: 'r',
      used: 99,
      limit: 12,
      level: FAILURE_GUIDANCE_THRESHOLDS.length + 5,
      budget: 'tool',
      recentCodes: [],
    });

    expect(beyond.payload.text.length).toBeGreaterThan(0);
    expect(beyond.payload.text).toContain('剩余 0 次');
  });
});

describe('投影', () => {
  /*
   * **D3 的逐字比对在 `test/session/model-visible.test.ts`**（那条机检扫全部注册键，
   * 且自带一个"钓鱼投影器"证明它咬得住）。这里只钉一件它管不着的事：
   * 投影产物的正文与事件里那一段**是同一个字符串**，而不是恰好长得像。
   */
  it('投影的正文逐字取自事件，不是投影时拼出来的', () => {
    const event = failureGuidanceEvent({
      runId: 'r',
      used: 6,
      limit: 12,
      level: 0,
      budget: 'tool',
      recentCodes: ['command-failed'],
    });

    const projection = projectFailureGuidance(event);

    expect(projection.kind).toBe('message');
    expect(projection.content).toEqual([{ kind: 'text', text: event.payload.text }]);
  });
});
