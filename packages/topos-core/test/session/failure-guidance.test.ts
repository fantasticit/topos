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
   * **两份预算给的是两套可执行建议，不只是换个名词。**
   *
   * 这一条被独立评审连着抓了两轮。第一轮：`guide()` 只盯主预算，一次纯超时的运行
   * 到死收不到一个字。第二轮：改成两份都看了，但正文只换了抬头那个标签——而文档里
   * 已经写着"两份的下一步不同（换路 vs 给更长的墙钟）"。**代码没兑现那句话**：
   * 纯超时的运行收到的仍是"去读退出码与标准错误的原文"，而超时进程的退出码是 `null`、
   * 标准错误常常整段是空的。
   *
   * 所以这里断的**不是"两段文本不同"**——那个断言换个标签就恒绿，正是它让上一轮
   * 的超售看起来有人守着。断的是两套建议各自出现了对方没有的**具体动作**。
   */
  it('两份预算的第一档给的是两套不同的可执行建议', () => {
    const shared = { runId: 'r', used: 6, limit: 12, level: 0, recentCodes: [] } as const;

    const tool = failureGuidanceEvent({ ...shared, budget: 'tool' }).payload.text;
    const retryable = failureGuidanceEvent({ ...shared, budget: 'retryable' }).payload.text;

    // 超时那份必须说到墙钟与后台——那才是它真正的下一步。
    expect(retryable).toContain('墙钟');
    expect(retryable).toContain('后台');
    // 而"去读标准错误的原文"对一个被墙钟收走的进程无效，不该出现在它那份里。
    expect(retryable).not.toContain('标准错误');
    expect(tool).toContain('标准错误');
    expect(tool).not.toContain('墙钟');
  });

  /*
   * 第二档两份的**要求**相同（把手里的东西交出去），但"再拖下去会怎样"不同：
   * 一份烧模型调用，一份烧用户的墙钟。后者要说出口，否则读不出紧迫性来自哪里。
   */
  it('两份预算的第二档警告的是两件不同的代价', () => {
    const shared = { runId: 'r', used: 9, limit: 12, level: 1, recentCodes: [] } as const;

    const tool = failureGuidanceEvent({ ...shared, budget: 'tool' }).payload.text;
    const retryable = failureGuidanceEvent({ ...shared, budget: 'retryable' }).payload.text;

    expect(retryable).toContain('墙钟');
    expect(tool).not.toContain('墙钟');
    // 两档共同的那一半（把结论交出去）在两份里都还在。
    for (const text of [tool, retryable]) {
      expect(text).toContain('结论');
    }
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
