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
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { applyWorkOperation, createWorkStore, workRootOf } from '@topos/plugin-work';
import {
  MEMBER_FRAME_TYPES,
  MEMBER_REPORT_FRAME,
  MEMBER_STATUS_FRAME,
  openBlackboard,
} from '@topos/plugin-team';
import { teamsDirOf } from '@topos/plugin-team/node';
import { writeSessionSummon } from '@/session-summon.js';

/** 会话召唤工作区里写的那支小队（开放召唤引用，提供方是团队插件）。 */
const SOLO = { provider: '@topos/plugin-team', id: 'solo' } as const;

import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([
      '@topos/plugin-external-agent',
      '@topos/plugin-subagent',
      '@topos/plugin-team',
      '@topos/plugin-work',
    ]),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

type TestHostOptions = NonNullable<Parameters<typeof platformWithHost>[1]>;

function withHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
  options: TestHostOptions = {},
): Promise<T> {
  return platformWithHost(run, {
    ...options,
    pluginCatalog: plugins.host.catalog,
    pluginContributions: plugins.host.registry,
  });
}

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

/** 只说一句话就收工——用来看装配出来的系统提示词，不真的派活起进程。 */
function saysNothing(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'quiet',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm0' };
      yield { type: 'text_delta', text: '知道了' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

const LOCAL_TEAM_MD = TEAM_MD.replace('- 撰稿: writer [可写]', '- 撰稿: local-claude-code [可写]');

const LOCAL_AGENT = JSON.stringify({
  id: 'local-claude-code',
  displayName: 'Claude Code',
  // **描述里不许出现「本机 Claude Code」**：专家清单本身也进提示词，那句话在描述里的话，
  // 下面那条断言在名单压根没接上时也成立——一条假绿。变异检验就是这么抓到它的。
  description: '按工作项要求实现并自测',
  instructions: '严格按工作项要求执行。',
  expert: 'local-claude-code',
  tools: [],
  writable: true,
  workdir: '/opt/code/project',
  runtime: { kind: 'local-cli', provider: 'claude', command: '/opt/bin/claude' },
});

const LOCAL_EXPERT = JSON.stringify({
  name: 'local-claude-code',
  description: '按工作项要求实现并自测',
  tools: [],
  mode: 'workspace-write',
});

/*
 * 名单上那位的专家**存在**（装配点那道 `assertTeamMembersExist` 因此放行），
 * 但它声明了一个本次装配没注册的工具——于是失败发生在**起跑那一刻**，
 * 正是实测踩到的那一种（Codex 的 `apply_patch` 留在了档案里）。
 */
const BROKEN_TEAM_MD = TEAM_MD.replace('- 撰稿: writer [可写]', '- 撰稿: broken-writer [可写]');

const BROKEN_EXPERT = JSON.stringify({
  name: 'broken-writer',
  description: '工具表里有一个本次装配没有的名字',
  tools: ['Read', 'apply_patch'],
  mode: 'workspace-write',
});

function memberFrameOf(envelope: unknown): Record<string, unknown> | undefined {
  const one = envelope as {
    type?: string;
    frame?: { kind?: string; event?: Record<string, unknown> };
  };
  const event = one.type === 'frame' && one.frame?.kind === 'event' ? one.frame.event : undefined;
  // 宿主信封里是线上原形（`{ type: <命名空间类型>, ...载荷 }`），解码器还没收进逃生舱。
  return typeof event?.type === 'string' && MEMBER_FRAME_TYPES.includes(event.type)
    ? event
    : undefined;
}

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
        await workspace.process.docs.write(
          `${teamsDirOf(workspace.scope.paths)}/solo/TEAM.md`,
          TEAM_MD,
        );
        await host.createSession('s1', 'w1');
        await writeSessionSummon(await host.workspaceOf('w1'), 's1', SOLO);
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
        const events = workspace.process.storage.createEventStore(workRootOf(workspace.scope.dir));
        const store = createWorkStore({
          session: { sessionId: 's1', streamId: 'session-s1', store: events },
          workspaceStore: events,
          applyOperation: applyWorkOperation,
        });
        /*
         * **成员是异步跑的**：团长那一轮落回 idle 时它才刚起来。轮询到它收尾，
         * 不睡固定时长（`control/rules/` 与 `condition-based-waiting` 那条：墙钟 sleep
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
        expect(marks.indexOf(`frame:${MEMBER_REPORT_FRAME}`)).toBeGreaterThan(-1);
        expect(marks.lastIndexOf('status:idle')).toBeGreaterThan(
          marks.indexOf(`frame:${MEMBER_REPORT_FRAME}`),
        );

        const board = openBlackboard({
          team: 'solo',
          store: workspace.process.storage.createEventStore(workRootOf(workspace.scope.dir)),
        });
        const posted = await board.read({});
        // 结论只走黑板：`by` 是成员名、`topic` 是工作项标识。
        expect(posted.map((one) => ({ by: one.by, topic: one.topic }))).toEqual([
          { by: '撰稿', topic: 'w1' },
        ]);
      },
      { transport: dispatchesToMember() },
    );
  }, 60_000);

  /*
   * **团长的名单上要说得出"这位由谁在跑"。**
   *
   * 实测事故：团长面对一支含本机 Claude Code 与 Codex 的小队，名单每行只有
   * 「名字 —— 稳定标识（可写）」，它判断不出这两位能不能联网、能不能跑命令，于是花了
   * 三十轮自己去抓网页，一条活都没派出去。
   *
   * 判据落在**真的装配一轮之后系统提示词里有没有那句话**——`teamPromptVars` 那条
   * 单测证明得了函数，证明不了组合根把 Agent 档案接了上去（CLAUDE.md 记着的
   * 「Wire 未完成不算完成」，以及那个 `orphanJobsOf` 的先例）。
   */
  it('成员的运行环境从 Agent 档案进到团长的名单上', async () => {
    const transport = saysNothing();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        const workspace = await host.workspaceOf('w1');
        await workspace.process.docs.write(
          `${teamsDirOf(workspace.scope.paths)}/solo/TEAM.md`,
          LOCAL_TEAM_MD,
        );
        await workspace.process.docs.write(
          `${workspace.scope.paths.experts}/local-claude-code.json`,
          LOCAL_EXPERT,
        );
        await workspace.process.docs.write(
          `${workspace.scope.paths.dir}/agents/local-claude-code.json`,
          LOCAL_AGENT,
        );
        await host.createSession('s1', 'w1');
        await writeSessionSummon(await host.workspaceOf('w1'), 's1', SOLO);
        await host.submit('s1', '先看看名单', 'workspace-write');
        await waitIdle(host);

        // **判据落在真的发出去的那份请求上**：提示词装配对不对，只有它说了算。
        const sent = JSON.stringify(transport.requests[0]?.messages ?? []);

        /*
         * **比的是名单那一行的完整形状**，不是「本机 Claude Code」这几个字。
         * 那几个字在提示词里另有两个出处（团队那一节讲名单格式时举了例、专家清单里
         * 也可能有），只比它的话，名单压根没接上时这条断言照样成立——变异检验实测
         * 抓到过这条假绿（把 `memberRuntimes` 改成 `{}` 之后它仍然绿）。
         */
        /*
         * **工作目录也要进名单**：团长写工作项细节时要用得上的路径，正是成员那一侧的
         * 起点。它不知道这一条，写出来的必读文件清单会以工作区根为基准——而成员根本
         * 不在那儿。
         */
        expect(sent).toContain(
          'local-claude-code；可写；本机 Claude Code，工作目录 /opt/code/project',
        );
      },
      { transport },
    );
  }, 60_000);

  /*
   * **起不来的成员也要留下一帧，且那一帧要带着成因。**
   *
   * 实测事故：两条成员工作项建出来即 `failed`，成因（"专家声明了未注册的工具"）只落在
   * `terminalReason` 上——而那是个只写字段。于是**一条 `member.*` 帧都没有**：界面上
   * 连一张卡都不存在，团长手里只有一句 `[失败]`，用户屏幕上什么都没有。
   *
   * 判据落在真的跑一轮之后**流上有没有那一帧**，不落在"我调了 emit"。
   */
  it('成员起不来时，失败与成因作为成员帧上屏', async () => {
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        const workspace = await host.workspaceOf('w1');
        await workspace.process.docs.write(
          `${teamsDirOf(workspace.scope.paths)}/solo/TEAM.md`,
          BROKEN_TEAM_MD,
        );
        await workspace.process.docs.write(
          `${workspace.scope.paths.experts}/broken-writer.json`,
          BROKEN_EXPERT,
        );
        await host.createSession('s1', 'w1');
        await writeSessionSummon(await host.workspaceOf('w1'), 's1', SOLO);
        const frames: Record<string, unknown>[] = [];
        const listener = (envelope: unknown): void => {
          const frame = memberFrameOf(envelope);
          if (frame !== undefined) {
            frames.push(frame);
          }
        };
        host.onEnvelope(listener);
        host.attach(listener, 's1', 0);
        await host.submit('s1', '让撰稿写一稿', 'workspace-write');
        await waitIdle(host);

        const failure = await until(async () =>
          frames.find((frame) => frame.type === MEMBER_STATUS_FRAME && frame.status === 'failed'),
        );

        expect(failure).toMatchObject({ member: '撰稿', workItemId: 'w1' });
        // 成因必须在那一帧上：只说"失败了"与什么都不说，对用户是同一件事。
        expect(String(failure.reason ?? '')).toContain('apply_patch');
      },
      { transport: dispatchesToMember() },
    );
  }, 60_000);

  /*
   * **档案的文件名与它声明的专家名可以不一样。**
   *
   * 名单那一句是按档案里的 `expert` 字段认人的（`run-wiring.ts` 的
   * `memberRuntimesOf` 把这个工作区的档案翻一遍、比 `profile.expert`），
   * **不是按文件名**。两者对不上很常见：用户改一次 Agent 的稳定标识、或者从别处
   * 导入一份档案。认错的现象是名单上那句「谁在跑它」整个消失，而屏幕上没有一处
   * 说得出为什么。变异检验：把那一比换成比文件名 → 当场红。
   */
  it('档案文件名与专家名不同时，按 expert 字段仍然认得出来', async () => {
    const transport = saysNothing();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        const workspace = await host.workspaceOf('w1');
        await workspace.process.docs.write(
          `${teamsDirOf(workspace.scope.paths)}/solo/TEAM.md`,
          LOCAL_TEAM_MD,
        );
        await workspace.process.docs.write(
          `${workspace.scope.paths.experts}/local-claude-code.json`,
          LOCAL_EXPERT,
        );
        // 档案落在一个**与专家名无关**的文件名下——直接按名字找那一步必然落空。
        await workspace.process.docs.write(
          `${workspace.scope.paths.dir}/agents/agent-7f3a.json`,
          JSON.stringify({ ...JSON.parse(LOCAL_AGENT), id: 'agent-7f3a' }),
        );
        await host.createSession('s1', 'w1');
        await writeSessionSummon(await host.workspaceOf('w1'), 's1', SOLO);
        await host.submit('s1', '先看看名单', 'workspace-write');
        await waitIdle(host);

        const sent = JSON.stringify(transport.requests[0]?.messages ?? []);

        expect(sent).toContain(
          'local-claude-code；可写；本机 Claude Code，工作目录 /opt/code/project',
        );
      },
      { transport },
    );
  }, 60_000);
});
