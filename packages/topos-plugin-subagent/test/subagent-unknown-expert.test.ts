/**
 * **拼错专家名必须当场失败，而不是"假成功"。**
 *
 * ## 坏掉的形态
 *
 * `subagent_start` 从前对一个不存在的专家名返回 `ok:true`（「已起子代理 #…」）。真相要
 * 等**一整轮之后**随失败报告回来，而树上已经落下两条工作项——容器项与一条 `failed` 的
 * 子代理记录。模型据返回值决定下一步，于是它会去等一个从来没跑起来的人，或者干脆
 * 按"派出去了"继续往下走。
 *
 * 根因在时序：专家配置是从盘上读的（异步），而 `SubagentLauncher` 是同步的
 * （`(spec) => SubagentLaunch`）。于是解析只能发生在 `launch().done` 那个已经起跑的
 * 异步体里——而那时**工作项早就建好了，工具也早就返回了**。
 *
 * ## 判据
 *
 * 三条，缺一不可：**当场失败**、**说得出可选项**（模型据此自我纠正的唯一信息）、
 * **树上一条工作项都不留**。第三条尤其重要：一条已经无人接手的 `failed` 记录会让
 * 界面与模型都以为"派过一次且办砸了"，而真相是它从来没被派出去过。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { resolveExpert } from '@core/expert/resolve';
import type { ExpertSource, ResolvedExpert } from '@core/expert/types';
import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import type { ToolContext } from '@core/tools/types';
import { applyWorkOperation, createWorkStore, type WorkStore } from '@topos/plugin-work';

import { createSubagentTools } from '@/tools';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, toolStep } from './support/loop';
import { wiring } from './support/wiring';

const CTX = {} as ToolContext;

/** 名字里**不含** `scout` 这个子串——否则"可选项回来了"会被模型自己的入参蒙混过关。 */
const TYPO = '侦察兵';

const SCOUT = JSON.stringify({
  name: 'scout',
  description: '大范围检索，读完给一份结论。',
  tools: ['Read'],
  mode: 'read-only',
});

const EXPERTS: ExpertSource = {
  list: async () => ['scout'],
  load: async (name: string) => (name === 'scout' ? SCOUT : null),
};

/** 与产线同一条解析路：`resolveExpert` 自己就会把可选项写进报错。 */
function resolver(): (name: string) => Promise<ResolvedExpert> {
  return (name) => resolveExpert({ name, source: EXPERTS, knownToolNames: ['Read'] });
}

const roots: string[] = [];
let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** 一份真的工作项存储：**判定全走 `work/tree.ts`**，替身测不出"有没有落东西"。 */
async function makeWork(): Promise<WorkStore> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-unknown-expert-'));
  roots.push(root);
  const store = createLocalEventStore({ root }) as EventStore<unknown>;
  return createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store },
    workspaceStore: store,
    applyOperation: applyWorkOperation,
  });
}

function subagentConfig() {
  return { experts: EXPERTS, lifecycleId: 'life-1', newId: () => 'sub-1' } as never;
}

/** 取模型这一次收到的**全部**消息（含上一轮的工具返回）。 */
function historyOf(one: AgentFixture, index: number): string {
  return JSON.stringify(one.transport.requests[index]?.messages ?? []);
}

describe('subagent_start 遇到不存在的专家名', () => {
  /**
   * **账本一次都不该被惊动。**
   *
   * 判据落在"起子代理那一步压根没被走到"上：账本被调用即当场抛错，而这条用例要求
   * 它绿着回来。只断言 `ok:false` 挡不住"先建后拆"那种改法——那种改法照样会在树上
   * 留下痕迹，也照样多花一次写。
   */
  it('当场失败、说得出可选项，且账本与树都没被碰过', async () => {
    const work = await makeWork();
    const registry = {
      start: () => {
        throw new Error('专家名都没解析过，账本不该被惊动');
      },
    } as never;
    const [start] = createSubagentTools({
      registry,
      work,
      newId: () => 'sub-1',
      experts: EXPERTS,
      resolveExpert: resolver(),
    });

    const result = await (
      start as { execute: (i: unknown, c: ToolContext) => Promise<{ ok: boolean; output: string }> }
    ).execute({ expert: TYPO, task: '查一下 A' }, CTX);

    expect(result.ok).toBe(false);
    // 可选项是模型唯一能自救的信息：只说"没有这个专家"等于让它继续猜。
    expect(result.output).toContain('scout');
    expect(await work.load()).toEqual([]);
  });
});

/**
 * **同一条判据走完整条产线链**：模型发出调用 → 派生运行扩展装的那一套 → 工作项树。
 *
 * 上面那条只证明工具自己判得对；这一条证明**产线上那份解析器真的被接上了**
 * （`createSubagentSuite` 递的是它起子代理时用的同一个），以及失败真的以失败的形态
 * 回到模型手里——而不是又变成一条要等下一轮的报告。
 */
describe('拼错名字这条路走完整条链', () => {
  it('模型这一轮就拿到失败与可选项，而树上一条工作项都没有', async () => {
    const work = await makeWork();
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          { callId: 'c1', name: 'subagent_start', input: { expert: TYPO, task: '查一下' } },
        ]),
        textStep('换个名字再来'),
      ],
    });

    await fixture
      .agent(wiring({ subagent: subagentConfig(), work: { store: work } }))
      .start({ input: [{ type: 'user.message', text: '找个人去查' }] });

    const settled = (await fixture.records()).find(
      (event) => event.type === 'tool.result' && event.name === 'subagent_start',
    );

    // 失败就是失败：模型据 `isError` 分流，不必去猜正文里那句话是什么意思。
    expect(settled).toMatchObject({ isError: true });
    // 可选项在**这一轮**就到了模型手上，不是一整轮之后随失败报告回来。
    expect(historyOf(fixture, 1)).toContain('scout');
    // 从来没被派出去过的一次，不该在树上留下"派过且办砸了"的证据。
    expect(await work.load()).toEqual([]);
  });
});
