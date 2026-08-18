/**
 * `subagent_wait`：派完之后**等它回来**。
 *
 * 为什么要有它：`subagent_start` 是发射后不管的，而报告只在父循环的**下一步步首**
 * 投递（`composition/subagent-suite.ts` 顶部那条纪律）。父代理手头没有别的活时，
 * 它会直接收尾——于是运行结束了、专家还在跑、报告没有任何地方可去。实测原话：
 * 「主 agent 会自己取消，说 subagent 还在处理中……自己接收了」。
 *
 * 本工具**不返回报告正文**：正文仍走步首投递那条唯一的路。它只负责"挡住这一步，
 * 直到人回来"——两条路都送正文的话，模型会收到两份一模一样的结论。
 *
 * 等待是**事件驱动**的：收尾时唤醒等待者，不轮询、不睡固定时长。用例里的交错
 * 靠手动收尾那个 launch 制造，不靠墙钟。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@/store/local/event-store';
import type { EventStore } from '@/store/types';
import { createSubagentTools } from '@/tools/subagent-tools';
import type { Tool, ToolContext } from '@/tools/types';
import { createSubagentRegistry, type SubagentLaunch } from '@/subagent/registry';
import { applyWorkOperation } from '@/work/tree';
import { createWorkStore } from '@/work/store';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const CTX = {} as ToolContext;

/** 一个**由用例决定何时收尾**的执行。等待的正确性只能这样测。 */
function controllable(): { launch: SubagentLaunch; finish: (summary: string) => void } {
  let settle: ((value: { ok: true; summary: string }) => void) | undefined;
  const done = new Promise<{ ok: true; summary: string }>((resolve) => {
    settle = resolve;
  });
  return {
    launch: { done, abort: () => settle?.({ ok: true, summary: '被叫停' }) },
    finish: (summary) => settle?.({ ok: true, summary }),
  };
}

async function makeTools(): Promise<{
  start: Tool;
  wait: Tool;
  handles: Array<{ finish: (summary: string) => void }>;
}> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-subagent-wait-'));
  roots.push(root);
  const store = createLocalEventStore({ root }) as EventStore<unknown>;
  const work = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store },
    workspaceStore: store,
    applyOperation: applyWorkOperation,
  });
  const handles: Array<{ finish: (summary: string) => void }> = [];
  let seq = 0;
  const registry = createSubagentRegistry({
    store: work,
    lifecycleId: 'life-1',
    launch: () => {
      const made = controllable();
      handles.push(made);
      return made.launch;
    },
  });
  const tools = createSubagentTools({ registry, work, newId: () => `sub-${(seq += 1)}` });
  const byName = new Map(tools.map((tool) => [tool.name, tool as Tool]));
  return { start: byName.get('subagent_start')!, wait: byName.get('subagent_wait')!, handles };
}

describe('subagent_wait', () => {
  it('还在飞的时候不返回，全部收尾之后才返回', async () => {
    const tools = await makeTools();
    await tools.start.execute({ expert: 'scout', task: 'A' }, CTX);
    await tools.start.execute({ expert: 'scout', task: 'B' }, CTX);

    let done = false;
    const waiting = tools.wait.execute({}, CTX).then((result) => {
      done = true;
      return result;
    });

    tools.handles[0]?.finish('甲说完了');
    // 让上一次收尾把微任务跑完：**只放行已排队的任务，不推进墙钟**。
    await Promise.resolve();
    await Promise.resolve();
    expect(done).toBe(false);

    tools.handles[1]?.finish('乙说完了');
    const result = await waiting;

    expect(done).toBe(true);
    expect(result.ok).toBe(true);
  });

  it('只等点名的那一个，别人还在飞也照样返回', async () => {
    const tools = await makeTools();
    await tools.start.execute({ expert: 'scout', task: 'A' }, CTX);
    await tools.start.execute({ expert: 'scout', task: 'B' }, CTX);

    const waiting = tools.wait.execute({ id: 'sub-1' }, CTX);
    tools.handles[0]?.finish('甲说完了');

    expect((await waiting).ok).toBe(true);
  });

  it('没有人在飞时立刻返回，不是错误', async () => {
    const tools = await makeTools();

    const result = await tools.wait.execute({}, CTX);

    expect(result.ok).toBe(true);
  });

  it('不返回报告正文——正文只走步首投递那一条路', async () => {
    const tools = await makeTools();
    await tools.start.execute({ expert: 'scout', task: 'A' }, CTX);
    const waiting = tools.wait.execute({}, CTX);
    tools.handles[0]?.finish('这是一份很长的结论正文');

    expect((await waiting).output).not.toContain('这是一份很长的结论正文');
  });
});
