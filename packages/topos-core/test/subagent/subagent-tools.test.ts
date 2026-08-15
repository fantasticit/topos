/**
 * tasks 5.3：子代理工具面。
 *
 * 重点只有一条：**两个子代理能同时在飞**。工作项树的根层恒为串行（`work/tree.ts`
 * 的不变量，且刻意没有开关），所以这件事只有靠一个标了「本层可并行」的**可见容器项**
 * 才成立。用真的 `WorkStore` + 真的 `applyWorkOperation` 跑——换成替身，
 * 这条恰恰测不出来，因为替身不会有那条不变量。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@/store/local/event-store';
import type { EventStore } from '@/store/types';
import { SUBAGENT_CONTAINER_ID, createSubagentTools } from '@/tools/subagent-tools';
import type { Tool, ToolContext } from '@/tools/types';
import { createSubagentRegistry, type SubagentLaunch } from '@/subagent/registry';
import { applyWorkOperation } from '@/work/tree';
import { createWorkStore } from '@/work/store';
import type { WorkStore } from '@/work/types';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const CTX = {} as ToolContext;

/** 一个永远不自己结束的子代理执行——除非被掐。这样"同时在飞"才是真的同时。 */
function pendingLaunch(): SubagentLaunch {
  let stop: (() => void) | undefined;
  return {
    done: new Promise((resolve) => {
      stop = () => resolve({ ok: true, summary: '被叫停' });
    }),
    abort: () => stop?.(),
  };
}

interface Harness {
  readonly start: Tool;
  readonly ask: Tool;
  readonly work: WorkStore;
}

async function makeTools(): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-subagent-tools-'));
  roots.push(root);
  const store = createLocalEventStore({ root }) as EventStore<unknown>;
  const work = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store },
    workspaceStore: store,
    applyOperation: applyWorkOperation,
  });
  let seq = 0;
  const registry = createSubagentRegistry({
    store: work,
    lifecycleId: 'life-1',
    launch: () => pendingLaunch(),
  });
  const [start, ask] = createSubagentTools({
    registry,
    work,
    newId: () => `sub-${(seq += 1)}`,
  });
  return { start: start as Tool, ask: ask as Tool, work };
}

describe('subagent_start', () => {
  it('两个子代理能同时在飞——靠一条可见的、标了可并行的容器项', async () => {
    const tools = await makeTools();

    const first = await tools.start.execute({ expert: 'scout', task: '查一下 A' }, CTX);
    const second = await tools.start.execute({ expert: 'scout', task: '查一下 B' }, CTX);

    expect(first.ok).toBe(true);
    // 没有容器项的话，这一条会被 `layer-busy` 拦下——根层恒为串行。
    expect(second.ok).toBe(true);

    const items = await tools.work.load();
    const container = items.find((item) => item.id === SUBAGENT_CONTAINER_ID);
    // 容器是**真实、可见、可审计**的一条工作项，不是账本层背地里绕过不变量。
    expect(container?.parallelChildren).toBe(true);
    expect(items.filter((item) => item.parentId === SUBAGENT_CONTAINER_ID)).toHaveLength(2);
  });

  it('容器项只建一次，重复起子代理不会堆出一堆容器', async () => {
    const tools = await makeTools();

    await tools.start.execute({ expert: 'scout', task: 'A' }, CTX);
    await tools.start.execute({ expert: 'scout', task: 'B' }, CTX);
    await tools.start.execute({ expert: 'scout', task: 'C' }, CTX);

    const containers = (await tools.work.load()).filter(
      (item) => item.id === SUBAGENT_CONTAINER_ID,
    );
    expect(containers).toHaveLength(1);
  });

  it('缺 expert 或 task 是入参错误，走返回值通道', async () => {
    const tools = await makeTools();

    const noExpert = await tools.start.execute({ task: '查点东西' }, CTX);
    const noTask = await tools.start.execute({ expert: 'scout' }, CTX);

    expect(noExpert.ok).toBe(false);
    expect(noTask.ok).toBe(false);
    expect(noExpert.code).toBe('invalid-input');
  });

  it('未知形态被拒，而不是当成缺省悄悄放过', async () => {
    const tools = await makeTools();

    const result = await tools.start.execute({ expert: 'scout', task: 'A', mode: '随便跑跑' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('one-shot');
  });

  it('工具描述里写着那条判据——模型看得见才算数', async () => {
    const tools = await makeTools();

    // "输入输出比超过十比一才值得"是子代理唯一的成立条件；
    // 只写在设计文档里、不写进描述里，模型不会知道。
    expect(tools.start.description).toContain('十比一');
  });
});

describe('subagent_ask', () => {
  it('对一次性形态追问被拒，且正文里带着结构化的码', async () => {
    const tools = await makeTools();
    await tools.start.execute({ expert: 'scout', task: 'A', mode: 'one-shot' }, CTX);

    const result = await tools.ask.execute({ id: 'sub-1', question: '再说说' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('not-continuable');
  });

  it('不存在的子代理走返回值通道，不抛异常', async () => {
    const tools = await makeTools();

    const result = await tools.ask.execute({ id: '压根没有', question: '在吗' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('subagent-not-found');
  });
});
