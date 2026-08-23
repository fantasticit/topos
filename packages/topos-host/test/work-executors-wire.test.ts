/**
 * **`assignee` 的两种执行体真的接上了没有。**
 *
 * 这条是整条链的最后一环：注册表怎么判、派发挂点什么时候问、成员执行体起什么、
 * 结局怎么写回树上——每一环都有自己的用例，但**没有一条能证明它们在真机上接上了**。
 * CLAUDE.md 把这类叫「Wire 未完成不算完成」，并记着一个同形状的先例
 * （`orphanJobsOf` 有实现、有用例、有导出，全仓零调用者）。本轮这四块此前也全是那样。
 *
 * 判据一律落在**真的跑一轮之后树上是什么**，不落在"我传了什么配置"：后者在
 * `createAgent` 那一侧接错线时照样绿。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { applyWorkOperation, createWorkStore } from '@topos/plugin-work';
import { openBlackboard } from '@topos/plugin-team';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * 第一轮建一条指派给成员的项并把它推进到进行中，然后收工。
 *
 * 用真的工具调用而不是直接写存储：要验的正是"模型这么做的时候，那个成员真的跑起来"。
 */
function dispatchesToMember(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  const steps = [
    {
      name: 'work_create',
      input: { id: 'w1', title: '写第一稿', assignee: 'member', member: '撰稿' },
    },
    { name: 'work_update', input: { id: 'w1', status: 'in_progress' } },
  ];
  return {
    id: 'dispatch',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const index = requests.length;
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(index)}` };
      const step = steps[index];
      if (step !== undefined) {
        yield { type: 'tool_call_start', callId: `c${String(index)}`, name: step.name };
        yield {
          type: 'tool_call_input_delta',
          callId: `c${String(index)}`,
          partialJson: JSON.stringify(step.input),
        };
        yield { type: 'tool_call_end', callId: `c${String(index)}` };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '交给撰稿了' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

const TEAM_MD = [
  '---',
  'name: solo',
  'description: 一个人的团队',
  'leader: chief-editor',
  '---',
  '',
  '## 团章',
  '',
  '把稿子写出来。',
  '',
  '## 成员',
  '',
  '- 撰稿: writer [可写]',
  '',
].join('\n');

const TERMINAL = new Set(['done', 'failed', 'cancelled']);

/** 轮询到条件成立。**不睡固定时长**：那在慢机器上是 flaky、在快机器上是白等。 */
async function until<T>(probe: () => Promise<T | undefined>, budgetMs = 30_000): Promise<T> {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error('等到超时：条件一直没成立');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function waitIdle(host: {
  onEnvelope: (fn: (envelope: unknown) => void) => () => void;
}): Promise<void> {
  await new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      const one = envelope as { type?: string; phase?: string };
      if (one.type === 'status' && one.phase === 'idle') {
        stop();
        resolve();
      }
    });
  });
}

/**
 * 把信封压成一串**可比较的记号**：`status:<phase>` 与 `frame:<事件类型>`。
 *
 * 判据要落在**顺序**上，而顺序只有在同一条流上才有意义——各记各的时间戳再比大小，
 * 比的是两个时钟。
 */
function markOf(envelope: unknown): string | undefined {
  const one = envelope as {
    type?: string;
    phase?: string;
    frame?: { kind?: string; event?: { type?: string } };
  };
  if (one.type === 'status') {
    return `status:${one.phase ?? ''}`;
  }
  if (one.type === 'frame' && one.frame?.kind === 'event') {
    return `frame:${one.frame.event?.type ?? ''}`;
  }
  return undefined;
}

describe('指派给成员的活，在真机上真的跑起来', () => {
  it('推进到进行中 → 成员跑完 → 那条项进终态、结论上了黑板', async () => {
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        const workspace = await host.workspaceOf('w1');
        await workspace.process.docs.write(`${workspace.scope.paths.teams}/solo/TEAM.md`, TEAM_MD);
        await host.createSession('s1', 'w1');
        // **订阅排在提交之前**：顺序判据要的是完整的一条流，漏掉开头就无从比较。
        const marks: string[] = [];
        const listener = (envelope: unknown): void => {
          const mark = markOf(envelope);
          if (mark !== undefined) {
            marks.push(mark);
          }
        };
        host.onEnvelope(listener);
        // 帧只发给**订阅了这条会话**的监听器；只 `onEnvelope` 拿得到状态、拿不到帧。
        host.attach(listener, 's1', 0);
        await host.submit('s1', '让撰稿写一稿', 'workspace-write');
        await waitIdle(host);

        /*
         * **必须读装配点用的那一份**：工作项落在 `<ws>/work` 那条流上，不是会话流
         * （`composition/tools.ts` 的 `createWorkStoreFor`）。读错一份的现象是
         * "树上什么都没有"，而那与"活根本没派出去"不可分辨——我第一次就读错了。
         */
        const events = workspace.process.storage.createEventStore(workspace.scope.paths.work);
        const store = createWorkStore({
          session: { sessionId: 's1', streamId: 'session-s1', store: events },
          workspaceStore: events,
          applyOperation: applyWorkOperation,
        });
        /*
         * **成员是异步跑的**：团长那一轮落回 idle 时它才刚起来。轮询到它收尾，
         * 不睡固定时长（`rules/` 与 `condition-based-waiting` 那条：墙钟 sleep
         * 在慢机器上是 flaky，在快机器上是白等）。
         */
        const target = await until(async () => {
          const found = (await store.load()).find((one) => one.id === 'w1');
          return found !== undefined && TERMINAL.has(found.status) ? found : undefined;
        });

        /*
         * **判据是「做完了」，不是「落到了某个终态」。**
         *
         * 这条断言此前写的是 `TERMINAL.has(target.status)`，而 `cancelled` 也在那个
         * 集合里——于是"成员被团长那一轮的收场当场杀掉"这件事它完全免疫。实测把它
         * 换成 `toBe('done')` 之后当场红：终态是 `cancelled`，`terminalReason` 是
         * 「成员以 interrupted 收场」，黑板上那条结论是一句「（未正常收尾：…）」。
         *
         * 也**不能写成 `not.toBe('in_progress')`**：那一条在 `target` 压根不存在时
         * 也成立（`undefined !== 'in_progress'`），于是"这一项从来没建出来"会被判成通过。
         */
        expect(
          target.status,
          `收尾状态是 ${target.status}；原因 ${target.terminalReason ?? '(无)'}`,
        ).toBe('done');

        /*
         * **界面落回空闲，必须排在成员回报之后。**
         *
         * 此前的帧序是（proposal §A2 实测）：`run.finished` → `status:idle` →
         * `member.status` / `member.report` / `work.delta`——三帧带着**已经结束的
         * 那次运行**的 runId 迟到，而团长早就不在了、没人去黑板取结论。
         * 收场条件改成「模型说完了**且**派出去的人都回来了」之后，这个顺序必须反过来。
         */
        expect(marks.indexOf('frame:member.report')).toBeGreaterThan(-1);
        expect(marks.lastIndexOf('status:idle')).toBeGreaterThan(
          marks.indexOf('frame:member.report'),
        );

        const board = openBlackboard({
          team: 'solo',
          store: workspace.process.storage.createEventStore(workspace.scope.paths.work),
        });
        const posted = await board.read({});
        // 结论只走黑板：`by` 是成员名、`topic` 是工作项标识。
        expect(posted.map((one) => ({ by: one.by, topic: one.topic }))).toEqual([
          { by: '撰稿', topic: 'w1' },
        ]);
      },
      { transport: dispatchesToMember(), env: { TOPOS_TEAM: 'solo' } },
    );
  }, 60_000);
});
