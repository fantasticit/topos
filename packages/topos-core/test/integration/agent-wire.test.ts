import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { isSuccessfulRun, type AgentEvent } from '@/protocol/events';
import type { BoundaryViolation } from '@/protocol/requests';
import type { SessionEvent } from '@/session/types';

import { toolStep, textStep, userInput } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

/**
 * **Wire（tasks 7.1）：一次把三件事凑齐的完整运行，且从组合根装起。**
 *
 * 并行、审批、重试三条性质各自都有单测，但它们**从未同时发生过**，而三者互相踩：
 * 重试让"这是第几次请求"错位；审批在并发的中途插入一次等待应答；被拒的那一个
 * 又必须不影响另外两个已经跑完的结果。更要紧的是——**这一切要经过组合根**：
 * 循环测试给的是手工装好的零件，接线本身错了它一条都不会红。
 *
 * 两处刻意的取舍，为的是不写出会随机翻红的用例：
 *
 *  1. **绝不真的等**：退避基数归零 + 假睡眠（夹具默认），审批直接给应答。
 *  2. **并发下的到达顺序不作数**：`tool.started` / `tool.finished` 谁先谁后由调度决定，
 *     因此断言先把工具事件按调用标识归位，再比对；顺序里真正有意义的那部分
 *     （同一调用先起后止、工具事件整体夹在重试通知与终态之间）另有断言守住。
 */
let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 越界判定器：只认 `Write`。**库不自带默认边界表**，这一份是本用例这个"部署方"的。 */
function writeNeedsApproval(root: string) {
  return (subject: {
    readonly toolName: string;
    readonly input: unknown;
  }): BoundaryViolation | undefined =>
    subject.toolName === 'Write'
      ? {
          kind: 'path.outside',
          path: String((subject.input as { path?: string }).path ?? ''),
          workspaceRoot: root,
          access: 'write',
          enforcedBy: 'policy',
        }
      : undefined;
}

function names(events: readonly AgentEvent[]): readonly string[] {
  return events.map((event) => event.type);
}

describe('端到端：并行工具 + 一次审批 + 一次重试（经组合根）', () => {
  it('三者同时发生时，事件序列与终态被固定，且被拒的那个不带走别人的结果', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        // ① 第一次请求撞限流：走退避重试，宿主必须看得见。
        { throws: Object.assign(new Error('rate limited'), { status: 429 }) },
        // ② 重试成功，模型一次发出两个工具调用（一读一写，因此并行）。
        toolStep([
          { callId: 'c-read', name: 'Read', input: { path: 'notes.md' } },
          { callId: 'c-write', name: 'Write', input: { path: 'out.md', contents: '不该被写进去' } },
        ]),
        // ③ 拿到两个结果后收尾。
        textStep('读到了，但写入被你拒绝了。'),
      ],
    });
    fs.writeFileSync(path.join(fixture.workspaceRoot, 'notes.md'), '工作区里的原始内容', 'utf8');

    const agent = fixture.agent({
      boundary: writeNeedsApproval(fixture.workspaceRoot),
      permission: async () => ({ type: 'permission', decision: 'rejected' }),
    });
    const result = await agent.start({ input: userInput('读 notes.md，再写 out.md') });

    // ── 终态 ────────────────────────────────────────────────────────────
    expect(result.status).toBe('ok');
    expect(result.reason).toBe('end_turn');
    expect(isSuccessfulRun(result.status)).toBe(true);
    expect(result.steps).toBe(2);
    expect(result.error).toBeUndefined();
    // 恰好一个终态事件——所有收尾路径都经同一个闭锁。
    expect(names(fixture.events).filter((type) => type === 'run.finished')).toHaveLength(1);

    // ── 被拒的那个不影响另一个 ────────────────────────────────────────
    const byCall = new Map(result.toolOutcomes.map((outcome) => [outcome.callId, outcome]));
    expect(byCall.get('c-read')?.status).toBe('ok');
    expect(byCall.get('c-read')?.result.output).toContain('工作区里的原始内容');
    expect(byCall.get('c-write')?.status).toBe('rejected');
    expect(byCall.get('c-write')?.approval?.decision).toBe('rejected');
    expect(byCall.get('c-write')?.approval?.cause).toBe('answered');
    // 未穿越边界的那次也留下了裁决记录，成因是"本就无需过问"。
    expect(agent.gate.decisions.map((decision) => decision.cause)).toEqual([
      'not-required',
      'answered',
    ]);
    // 拒绝的落点是**没有真的写盘**，不只是结果里写着"被拒绝"。
    expect(fs.existsSync(path.join(fixture.workspaceRoot, 'out.md'))).toBe(false);

    // ── 事件序列 ──────────────────────────────────────────────────────
    const sequence = names(fixture.events);
    expect(sequence[0]).toBe('run.started');
    expect(sequence.at(-1)).toBe('run.finished');
    // 重试对宿主可见：没有这条，用户看到的只是长时间卡住。
    const retryNotice = fixture.events.find(
      (event) => event.type === 'notice' && event.code === 'MODEL_RETRY',
    );
    expect(retryNotice).toBeDefined();
    expect(sequence.indexOf('notice')).toBeLessThan(sequence.indexOf('tool.started'));

    // 每个工具事件都带调用标识，界面据它分组而不是按到达顺序拼接。
    const toolEvents = fixture.events.filter(
      (event): event is Extract<AgentEvent, { callId: string }> =>
        event.type === 'tool.started' || event.type === 'tool.finished',
    );
    expect(toolEvents).toHaveLength(4);
    expect(new Set(toolEvents.map((event) => event.callId))).toEqual(
      new Set(['c-read', 'c-write']),
    );
    for (const callId of ['c-read', 'c-write']) {
      const own = toolEvents.filter((event) => event.callId === callId).map((e) => e.type);
      expect(own).toEqual(['tool.started', 'tool.finished']);
    }
  });

  it('整轮的会话日志自洽：系统提示词、用户输入、助手消息与两条工具结果都在', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([{ callId: 'c-1', name: 'Read', input: { path: 'notes.md' } }]),
        textStep('好了。'),
      ],
    });
    fs.writeFileSync(path.join(fixture.workspaceRoot, 'notes.md'), '内容', 'utf8');

    await fixture.agent().start({ input: userInput('读一下') });
    const records: readonly SessionEvent[] = await fixture.records();
    const types = records.map((record) => record.type);

    // 系统提示词由组合根落成会话事件——不落这条，重放时拿不到当时的提示词。
    expect(types.filter((type) => type === 'system.prompt')).toHaveLength(1);
    expect(types).toContain('user.message');
    expect(types.filter((type) => type === 'tool.result')).toHaveLength(1);
    // 轮次留痕：开始与结束各一条，空轮次与被拒轮次也各有自己的码。
    const notices = records.filter((record) => record.type === 'session.notice');
    expect(notices.map((notice) => notice.code)).toEqual([
      'topos.turn.started',
      'topos.model.tool-output-budget',
      'topos.turn.ended',
    ]);
  });

  it('工具面真的接上了沙箱与两个子进程端口：Bash 穿沙箱，Glob 不穿', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          { callId: 'c-bash', name: 'Bash', input: { command: 'echo hi' } },
          { callId: 'c-glob', name: 'Glob', input: { pattern: '*.md' } },
        ]),
        textStep('跑完了。'),
      ],
    });

    await fixture.agent().start({ input: userInput('跑一下') });

    // Bash 的 argv 被沙箱包装过（假沙箱加了前缀），Glob 的没有——两条接缝确实是两条。
    expect(fixture.runner.calls[0]?.argv[0]).toBe('fake-confine');
    expect(fixture.searchRunner.calls[0]?.argv[0]).not.toBe('fake-confine');
    // 受限进程的工作目录就是工作区根，全局只此一份事实。
    expect(fixture.runner.calls[0]?.cwd).toBe(fixture.workspaceRoot);
  });

  it('后端只报告 partial 而部署要求 full 时命令不启动，且整次运行就此终止', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([{ callId: 'c-bash', name: 'Bash', input: { command: 'echo hi' } }]),
        // 这一条**不该被用到**：一旦被用到，就说明模型又被问了一遍，
        // 而它下一步只会重发同一条命令——fail-closed 退化成原地重试的经典形态。
        textStep('这句话不该出现。'),
      ],
      enforcement: 'partial',
    });

    const result = await fixture.agent({ requiredEnforcement: 'full' }).start({
      input: userInput('跑一下'),
    });

    // 核对发生在启动之前：进程根本没起。
    expect(fixture.runner.calls).toEqual([]);
    expect(result.toolOutcomes[0]?.result.code).toBe('enforcement-insufficient');
    // 「命令从未执行」这一类必须终止整次运行，而不是把错误丢回给模型。
    expect(result.toolOutcomes[0]?.failure).toBe('never-ran');
    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('TOOL_EXECUTION_IMPOSSIBLE');
    expect(result.error?.retryable).toBe(false);
    expect(result.steps).toBe(1);
  });
});
