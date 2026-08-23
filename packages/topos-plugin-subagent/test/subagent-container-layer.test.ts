/**
 * 子代理的并发容器**不该占住根层名额**。
 *
 * 容器是一条分组项，不是"正在干的活"。它此前建成 `in_progress`，而根层恒为串行
 * （`work/gates.ts` 第 1 条），于是两个方向都炸：
 *
 *  - 模型先开了自己的根层任务，再派专家 → 建容器被 `layer-busy` 拒；而
 *    `ensureContainer` 不看返回值，最终抛出来的是「父项 subagents 不存在」，
 *    与真实原因毫无关系。
 *  - 反过来先派专家，容器就**永远**占着根层那一个名额（没有任何东西会收尾它），
 *    这个会话里模型再也开不了自己的任务。拒绝理由还建议它把容器推进终态——
 *    那会级联取消，把正在飞的子代理一起干掉。
 *
 * 修法是让容器**不占名额**：它是分组，不是工作。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import type { ResolvedExpert } from '@core/expert/types';
import { createSubagentTools } from '@/tools';
import type { Tool, ToolContext } from '@core/tools/types';
import { createSubagentRegistry, type SubagentLaunch } from '@/registry';
import { applyWorkOperation } from '@topos/plugin-work';
import { createWorkStore } from '@topos/plugin-work';
import type { WorkStore } from '@topos/plugin-work';

/** 本组用例不关心专家清单；`subagent_experts` 有自己的用例文件。 */
const NO_EXPERTS = { list: async () => [], load: async () => null };

/**
 * 本组用例**不测专家解析**（那是 `subagent-unknown-expert.test.ts` 的活）：一律放行。
 *
 * 放行而不是省略：`resolveExpert` 是必填的，缺省即跳过校验会让"拼错名字是假成功"
 * 这个缺陷在某些装配下悄悄复活，而那种半成立的修复没有任何地方报得出来。
 */
const ANY_EXPERT = async (): Promise<ResolvedExpert> => ({}) as ResolvedExpert;

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const CTX = {} as ToolContext;

function pendingLaunch(): SubagentLaunch {
  let stop: (() => void) | undefined;
  return {
    done: new Promise((resolve) => {
      stop = () => resolve({ ok: true, summary: '被叫停' });
    }),
    abort: () => stop?.(),
  };
}

async function harness(): Promise<{ start: Tool; work: WorkStore }> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-container-layer-'));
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
  const tools = createSubagentTools({
    registry,
    work,
    newId: () => `sub-${(seq += 1)}`,
    experts: NO_EXPERTS,
    resolveExpert: ANY_EXPERT,
  });
  return { start: tools.find((tool) => tool.name === 'subagent_start') as Tool, work };
}

const myTask = {
  kind: 'create' as const,
  item: {
    id: 'task-1',
    title: '我自己在干的事',
    status: 'in_progress' as const,
    scope: 'session' as const,
    assignee: { kind: 'self' as const },
    origin: { kind: 'model' as const },
  },
};

describe('并发容器与根层名额', () => {
  it('模型手头有活时照样派得出专家', async () => {
    const h = await harness();
    expect((await h.work.apply([myTask])).ok).toBe(true);

    const dispatched = await h.start.execute({ expert: 'scout', task: '查一下 A' }, CTX);

    expect(dispatched.ok).toBe(true);
  });

  it('派出专家之后，根层照样开得了自己的任务', async () => {
    const h = await harness();
    await h.start.execute({ expert: 'scout', task: '查一下 A' }, CTX);

    const made = await h.work.apply([myTask]);

    expect([made.ok, (made as { code?: string }).code]).toEqual([true, undefined]);
  });

  it('两个子代理仍然能同时在飞', async () => {
    const h = await harness();

    const first = await h.start.execute({ expert: 'scout', task: 'A' }, CTX);
    const second = await h.start.execute({ expert: 'scout', task: 'B' }, CTX);

    expect([first.ok, second.ok]).toEqual([true, true]);
  });
});

describe('建不出容器时的报错', () => {
  /*
   * 这条用替身而不是真存储：容器现在建成 `pending`、又没有父项，树上已经没有任何
   * 一条不变量拦得住它——也就是说这条守卫在**今天**的规则下不可达。留着它是因为
   * 它挡的是一类已经发生过的事故（建容器被拒 → 继续往下走 → 抛出「父项不存在」，
   * 与真实原因毫无关系）。规则一旦变（有人把容器改回进行中、或给这一层加一道闸门），
   * 没有这条守卫就会原地复发。替身让它可被杀死，而不是留一段没人测得到的代码。
   */
  it('原样抬出树给的理由，不再抛「父项不存在」', async () => {
    const h = await harness();
    const refusing: WorkStore = {
      ...h.work,
      load: () => h.work.load(),
      apply: async () => ({ ok: false, code: 'layer-busy', message: '同层已有进行中的工作项 X' }),
    };
    let seq = 0;
    const registry = createSubagentRegistry({
      store: refusing,
      lifecycleId: 'life-2',
      launch: () => pendingLaunch(),
    });
    const start = createSubagentTools({
      registry,
      work: refusing,
      newId: () => `sub-${(seq += 1)}`,
      experts: NO_EXPERTS,
      resolveExpert: ANY_EXPERT,
    }).find((tool) => tool.name === 'subagent_start') as Tool;

    const result = await start.execute({ expert: 'scout', task: 'A' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('同层已有进行中的工作项 X');
    expect(result.output).not.toContain('不存在');
  });
});
