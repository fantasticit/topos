/**
 * 团队成员的**执行体**：把一条"指派给某成员"的工作项变成一次真的在跑的运行。
 *
 * 在这之前 `role: 'member'` 全仓只出现在测试里——`TEAM.md` 里那份成员名单是纯配置，
 * **没人去跑他们**。于是一个激活的团队实际给到的只有团章、黑板与编排权闸门。
 *
 * 四条性质，每一条都对应一种"跑起来了但是错的"：
 *
 *  1. **成员有自己的会话日志**（上下文防火墙）。共用父日志的话防火墙只剩一句口号。
 *  2. **工具面按它的专家白名单裁**，且 `writable` 决定文件效果模式——缺省不可写。
 *  3. **成员身份下 `subagent_*` / `team_start` / `team_create` 一个都不装**：
 *     子代理是按成员数展开的扇出，换团队则是把编排权整条绕过去。
 *  4. **结论只走黑板**，不走子代理那个收件箱——那是父子直连的通道，用在这里等于
 *     在「成员之间只经黑板间接可见」上开一条后门。
 */
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  MEMBER_REPORT_FRAME,
  MEMBER_STARTED_FRAME,
  MEMBER_STATUS_FRAME,
} from '@/protocol/member-frames';
import { memberFramesOf } from './support/member-frames';

import { TEAM_ADMIN_TOOL_NAMES } from '@/admin-tools';
import {
  EXTERNAL_HANDBACK_NOTE,
  MEMBER_DISPATCH_NOTE,
  createMemberStarter,
  dependencyBriefing,
  isMemberSessionId,
  MEMBER_SESSION_MARK,
  memberAgentConfig,
  memberSessionIdOf,
} from '@/member';
import { memberActivityFramePayloadOf } from '@/member-activity';
import { createMemberRegistry } from '@/member-registry';
import { openBlackboard } from '@/index';
import { teamConfigOf } from '@/runtime';

import { wiring } from './support/wiring';
import type { AgentEvent } from '@core/protocol/index';
import { openSessionContext, type Tool } from '@topos/core';
import { memberAssignee, type TeamConfig } from '@/types';
import { workRootOf, workStoreFor, type WorkItem } from '@topos/plugin-work';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('外部 Agent 成员', () => {
  it('工作约定与任务先落成员日志，再交给外部执行入口', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const base = {
      ...BASE,
      ...wiring({ team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM } }),
    } as never;
    const leader = fixture.agent(base);
    const received: string[] = [];
    const starter = createMemberStarter(fixture.run, base, {
      members: createMemberRegistry(),
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
      instructions: async () => '只报告可复现的问题。',
      delegate:
        async () =>
        async ({ task }) => {
          received.push(task);
          return '外部评审完成。';
        },
    });

    const started = await starter(itemFor('审阅'), { emit: () => undefined });
    const outcome = await started.done;
    const session = openSessionContext(fixture.workspace, { sessionId: outcome.sessionId });
    const records = await session.log.records();
    session.dispose();

    expect(outcome.summary).toBe('外部评审完成。');
    expect(received[0]).toContain('只报告可复现的问题。');
    expect(
      records.some(
        (record) =>
          record.value.type === 'user.message' && record.value.text === (received[0] ?? ''),
      ),
    ).toBe(true);
    expect(fixture.transport.requests).toHaveLength(0);
  });

  it('外部执行体交回的过程条目经同一个帧出口交给成员卡那一层，带着这位成员与这项工作', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const base = {
      ...BASE,
      ...wiring({ team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM } }),
    } as never;
    const leader = fixture.agent(base);
    const emitted: AgentEvent[] = [];
    const starter = createMemberStarter(fixture.run, base, {
      members: createMemberRegistry(),
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
      delegate:
        async () =>
        async ({ onActivity }) => {
          onActivity?.({ kind: 'status', text: '读完 README', level: 'info' });
          return '外部评审完成。';
        },
    });

    const item = itemFor('审阅');
    const started = await starter(item, { emit: (event) => emitted.push(event) });
    await started.done;

    expect(emitted.map(memberActivityFramePayloadOf).filter(Boolean)).toEqual([
      {
        member: '审阅',
        workItemId: item.id,
        entry: { kind: 'status', text: '读完 README', level: 'info' },
      },
    ]);
  });

  /*
   * **外部 Agent 的工具表是虚构的，不该是一道硬门禁。**
   *
   * `claude -p` / `codex exec` 带的是它们自己的工具，Topos 这一侧那份清单对它们
   * 一个字都不起作用。而此前起跑之前必先 `resolveExpert`，于是清单里随便一个本次
   * 装配没注册的名字（实测是 Codex 的 `apply_patch`）会让分发在**起跑前**就死掉——
   * 两条成员工作项建出来即 `failed`，团长只看到一句「失败」，用户什么都看不到。
   */
  it('外部 Agent 成员：专家声明了本次装配没有的工具，仍然起得到执行入口', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await writeWorkspaceExpert(fixture, 'external-cli', {
      name: 'external-cli',
      description: '本机命令行 Agent',
      tools: ['Read', 'apply_patch'],
      mode: 'workspace-write',
    });
    const team: TeamConfig = {
      ...TEAM,
      members: [{ name: '审阅', expert: 'external-cli', writable: true }],
    };
    const base = {
      ...BASE,
      ...wiring({ team: { actor: { team: team.name, role: 'leader' }, config: team } }),
    } as never;
    const leader = fixture.agent(base);
    const starter = createMemberStarter(fixture.run, base, {
      members: createMemberRegistry(),
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
      delegate: async () => async () => '外部评审完成。',
    });

    const started = await starter(itemForTeam(team, '审阅'), { emit: () => undefined });
    const outcome = await started.done;

    expect(outcome.status).toBe('completed');
    expect(outcome.summary).toBe('外部评审完成。');
  });

  it('用户中止后外部进程抛错，成员仍以被中断收场', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const base = {
      ...BASE,
      ...wiring({ team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM } }),
    } as never;
    const leader = fixture.agent(base);
    const members = createMemberRegistry();
    let entered = (): void => undefined;
    const running = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const starter = createMemberStarter(fixture.run, base, {
      members,
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
      delegate:
        async () =>
        async ({ signal }) => {
          entered();
          return await new Promise<string>((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('退出码 null')), {
              once: true,
            });
          });
        },
    });

    const started = await starter(itemFor('审阅'), { emit: () => undefined });
    await running;
    members.cancelAll('用户手动停止');
    const outcome = await started.done;

    expect(outcome.status).toBe('interrupted');
    /*
     * 判据是**「谁掐的」这句话进得了终态**，不是那段话逐字长什么样：用户按停、会话归档、
     * 墙钟上限到点三者在信号上完全同形，分得开全靠这一句。外面那层「下一步」由
     * `member-failure.ts` 统一补，措辞归它管（`rules/user-facing-copy.md` 禁止断言文案）。
     */
    expect(outcome.reason).toContain('用户手动停止');
  });

  /*
   * 反过来那一半：**没有外部执行入口时，那道门禁必须还在**。专家名拼错、工具名打错
   * 都只有这一刻会被发现，放行的结果是一位成员端着一份被悄悄砍掉一半的能力开跑。
   */
  it('内部成员：专家声明了本次装配没有的工具时照旧起不来', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await writeWorkspaceExpert(fixture, 'inhouse', {
      name: 'inhouse',
      description: '内部专家',
      tools: ['Read', 'apply_patch'],
      mode: 'read-only',
    });
    const team: TeamConfig = {
      ...TEAM,
      members: [{ name: '审阅', expert: 'inhouse' }],
    };
    const base = {
      ...BASE,
      ...wiring({ team: { actor: { team: team.name, role: 'leader' }, config: team } }),
    } as never;
    const leader = fixture.agent(base);
    const starter = createMemberStarter(fixture.run, base, {
      members: createMemberRegistry(),
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
    });

    await expect(starter(itemForTeam(team, '审阅'), { emit: () => undefined })).rejects.toThrow(
      /apply_patch/,
    );
  });
});

/** 往工作区那一层写一份专家资产。**真写盘**：这条路要测的正是解析读盘那一段。 */
async function writeWorkspaceExpert(
  target: AgentFixture,
  name: string,
  body: Record<string, unknown>,
): Promise<void> {
  const dir = target.workspace.scope.paths.experts;
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${name}.json`), JSON.stringify(body, null, 2), 'utf8');
}

describe('外部 Agent 成员的通信', () => {
  /*
   * **实测事故**：一位跑本机 CLI 的成员在结论里写「当前会话没有黑板写入工具，因此未能
   * 写入 topic=…」。它说得对——外部进程手上没有本仓的任何工具。而运行时此前还给它发了
   * 一句「着手之前先用 blackboard_read 按 topic=… 取回来」，那是一条它**执行不了**的
   * 机器指令，且前置结论因此一个字都没到它手上。
   *
   * 修法：**前置结论直接内联进任务文本**，并明说"最终回复就是结论"。
   */
  it('前置结论内联进任务，不再发它执行不了的取结论指令', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const base = {
      ...BASE,
      ...wiring({ team: { actor: { team: TEAM.name, role: 'leader' }, config: TEAM } }),
    } as never;
    const board = openBlackboard({
      team: TEAM.name,
      store: fixture.workspace.process.storage.createEventStore(
        workRootOf(fixture.workspace.scope.dir),
      ),
    });
    await board.write({ by: '撰稿', topic: 'w-前置', content: '初稿已完成，重点在第三节。' });
    const leader = fixture.agent(base);
    const received: string[] = [];
    const starter = createMemberStarter(fixture.run, base, {
      members: createMemberRegistry(),
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
      delegate:
        async () =>
        async ({ task }) => {
          received.push(task);
          return '照办了。';
        },
    });

    const item = { ...itemFor('审阅'), dependsOn: ['w-前置'] } as WorkItem;
    await (
      await starter(item, { emit: () => undefined })
    ).done;

    const sent = received[0] ?? '';
    expect(sent).toContain('初稿已完成，重点在第三节。');
    // 它没有这个工具；发这句话只会让它去找一个不存在的东西。
    expect(sent).not.toContain('blackboard_read');
  });

  it('明确告诉它最终回复就是交回团队的结论', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const base = {
      ...BASE,
      ...wiring({ team: { actor: { team: TEAM.name, role: 'leader' }, config: TEAM } }),
    } as never;
    const leader = fixture.agent(base);
    const received: string[] = [];
    const starter = createMemberStarter(fixture.run, base, {
      members: createMemberRegistry(),
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
      delegate:
        async () =>
        async ({ task }) => {
          received.push(task);
          return '照办了。';
        },
    });

    await (
      await starter(itemFor('审阅'), { emit: () => undefined })
    ).done;

    expect(received[0] ?? '').toContain(EXTERNAL_HANDBACK_NOTE);
    expect(received[0] ?? '').toContain(MEMBER_DISPATCH_NOTE);
  });

  /*
   * **内部成员那条路一个字都不变**：它手上有黑板两件套，按需去拉是既有裁决
   * （黑板是纯拉取的）。把结论提前灌给它，等于让每一次派活都先付一次全量读。
   */
  it('内部成员照旧收到那句去黑板取结论的指令', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好了')] });
    const base = {
      ...BASE,
      ...wiring({ team: { actor: { team: TEAM.name, role: 'leader' }, config: TEAM } }),
    } as never;
    const leader = fixture.agent(base);
    const starter = createMemberStarter(fixture.run, base, {
      members: createMemberRegistry(),
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
    });

    const item = { ...itemFor('审阅'), dependsOn: ['w-前置'] } as WorkItem;
    const started = await starter(item, { emit: () => undefined });
    const outcome = await started.done;
    const session = openSessionContext(fixture.workspace, { sessionId: outcome.sessionId });
    const records = await session.log.records();
    session.dispose();
    const sent = records
      .map((record) => record.value)
      .find(
        (event): event is { type: 'user.message'; text: string } => event.type === 'user.message',
      );

    expect(sent?.text ?? '').toContain('blackboard_read');
    expect(sent?.text ?? '').toContain(MEMBER_DISPATCH_NOTE);
  });
});

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  leader: 'planner',
  members: [
    { name: '撰稿', expert: 'writer', writable: true },
    { name: '审阅', expert: 'reviewer' },
  ],
  charter: '把这次交付做完',
};

function itemFor(member: string): WorkItem {
  return itemForTeam(TEAM, member);
}

function itemForTeam(team: TeamConfig, member: string): WorkItem {
  return {
    id: `w-${member}`,
    title: `${member}要做的事`,
    detail: '细节在这里',
    status: 'in_progress',
    scope: 'session',
    assignee: memberAssignee(team.name, member),
    origin: { kind: 'model' },
  } as WorkItem;
}

/**
 * **一份"确实配了"的团长配置**：子代理配全了、事件出口也真的接着东西。
 *
 * 禁令要挡的正是它。少了这一层，"成员拿不到子代理""成员的中间过程不上线"两条用例
 * 在"本来就没配"时也全绿——实测确认过：把 `subagent: undefined` 与 `events: undefined`
 * 两行删掉，十二条用例一条都不红。这与 `team-wiring.test.ts` 里那条注释是同一个坑。
 */
const SUBAGENT = {
  experts: { load: async () => null, list: async () => [] },
  lifecycleId: 'life-1',
  newId: () => 'sub-1',
} as const;

const BASE = {
  modelName: 'm',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
} as const;

/**
 * 一个名叫 `Skill` 的替身工具。
 *
 * **本包不依赖 `@topos/plugin-skill`**（它与团队之间没有任何关系），而这里要证明的
 * 事情只与**名字**有关：技能插件把 `Skill` 同时注册为工具并写进
 * `optionalExpertToolNames`，"装了就给、没装也起得来"这条两半都得有人守。
 * 用替身正好把判据钉在通用运行贡献接线，不让团队插件反向依赖技能插件的实现。
 */
const FAKE_SKILL: Tool = {
  name: 'Skill',
  description: '替身：本次装配注册了一个叫这个名字的工具',
  inputSchema: { type: 'object', properties: {} },
  execute: () => Promise.resolve({ ok: true, output: '' }),
};

async function runMember(
  member: string,
  emitted: AgentEvent[] = [],
  extraTools: readonly Tool[] = [],
  item: WorkItem = itemFor(member),
  execution?: { readonly kind: 'local-cli'; readonly provider: string },
) {
  fixture = await makeAgentFixture({ attempts: [textStep('我做完了，结论是三条。')] });
  // 团长这一轮的事件出口：**成员的任何一帧都不该落进它**。
  const leaderSeen: AgentEvent[] = [];
  const base = {
    ...BASE,
    events: (event: AgentEvent) => leaderSeen.push(event),
    ...wiring({
      team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM },
      subagent: SUBAGENT as never,
    }),
    /*
     * 宿主真的会给这一条（`run-driver.ts` 把桌面主题目录放进来，好让模型写得进新主题），
     * 且它必须落在数据根之内——`assertRuntimeWriteAccess` 装配期就拒绝别处的根。
     * 不在夹具里摆上它，"派生运行不继承它"那条用例在"本来就没有"时也全绿。
     */
    runtimeWritableRoots: [`${fixture.home}/desktop/themes`],
    ...(extraTools.length === 0
      ? {}
      : { extraTools, optionalExpertToolNames: extraTools.map((tool) => tool.name) }),
  } as never;
  /*
   * **先装出团长那一份工具面**，再把它当裁剪源交下去——生产路径就是这么走的
   * （`work-executors.ts` 的 `ready(agent, config)` 手里正好有这两样）。
   * 不交这一份，专家白名单就是空转：实测过那个形态，只读成员端着全套 17 个工具。
   */
  const leader = fixture.agent(base);
  const store = workStoreFor(fixture.run, base);
  if (store === undefined) {
    throw new Error('测试未装配工作项存储');
  }
  const dependencies = (item.dependsOn ?? []).map((id): WorkItem => ({
    id,
    title: id,
    status: 'done',
    scope: item.scope,
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
  }));
  if (dependencies.length > 0) {
    const seeded = await store.apply(
      dependencies.map((dependency) => ({ kind: 'create' as const, item: dependency })),
    );
    if (!seeded.ok) {
      throw new Error(seeded.message);
    }
  }
  const created = await store.apply([{ kind: 'create', item }]);
  if (!created.ok) {
    throw new Error(created.message);
  }
  const active = created.items.find((one) => one.id === item.id);
  if (active === undefined) {
    throw new Error('测试未读到已启动的成员工作项');
  }
  // 建账由同一个存储投影发出 `work.delta`；本探针只观测成员运行是否泄漏到团长出口。
  leaderSeen.length = 0;
  const starter = createMemberStarter(fixture.run, base, {
    members: createMemberRegistry(),
    inheritedTools: leader.tools,
    experts: fixture.run.session.workspace.experts,
    ...(execution === undefined ? {} : { execution: async () => execution }),
  });
  const started = await starter(active, {
    emit: (event: AgentEvent) => emitted.push(event),
  });
  return { started, emitted, leaderSeen };
}

/**
 * **一个模型自己建出来的成员**：专家配置由本用例落进工作区，白名单由入参给。
 *
 * 与 `runMember` 分开而不是加一个可选参数，是因为它多装一样东西：`admin`。
 * 没有它，团长这一轮手上根本没有管理面三件套，"成员拿不到它们"这条断言就变成了
 * 在挡一个本来就不存在的东西——而那种用例永远不会红。
 */
async function runSelfMadeMember(tools: readonly string[]) {
  fixture = await makeAgentFixture({ attempts: [textStep('我做完了。')] });
  await fixture.workspace.experts.save?.(
    'self-made',
    JSON.stringify({ name: 'self-made', description: '模型自己建的专家', tools }),
  );
  const base = {
    ...BASE,
    ...wiring({
      team: {
        actor: { team: 'delivery', role: 'leader' },
        config: { ...TEAM, members: [{ name: '自建', expert: 'self-made' }] },
      },
      // 管理面**必须真的装上**：`team_start` 那三个工具对象由它造出来，
      // 而成员正是经"团长已经造好的那批"把它们捡走的。
      admin: { teams: { list: async () => [], load: async () => null }, select: async () => {} },
      subagent: SUBAGENT as never,
    }),
  } as never;
  const leader = fixture.agent(base);
  const starter = createMemberStarter(fixture.run, base, {
    members: createMemberRegistry(),
    inheritedTools: leader.tools,
    experts: fixture.run.session.workspace.experts,
  });
  const started = await starter(itemFor('自建'), { emit: () => {} });
  await started.done;
  return { started: { ...started, leaderToolNames: leader.tools.map((tool) => tool.name) } };
}

describe('成员执行体', () => {
  it('起得来，且用的是**自己的**会话日志——父会话里没有它的中间过程', async () => {
    const { started } = await runMember('撰稿');

    const outcome = await started.done;

    expect(outcome.sessionId).not.toBe(fixture?.run.session.sessionId);
    // 会话标识的字符集是封闭的，而成员名可以是任何东西（包自带团队的成员就叫中文）。
    // 断言"合法"而不是"含成员名"：后者恰恰是会把中文名团队整批挡在门外的那个写法。
    expect(outcome.sessionId).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
  });

  it('身份是成员，不是团长——编排权闸门与团章都靠它', async () => {
    const { started } = await runMember('撰稿');

    expect(teamConfigOf(started.config)?.actor).toMatchObject({
      team: 'delivery',
      role: 'member',
      member: '撰稿',
    });
  });

  it('可写成员按可写跑，缺省成员只读——缺省不可写与子代理同一条理由', async () => {
    const writable = await runMember('撰稿');
    const readOnly = await runMember('审阅');

    expect(writable.started.config.deploymentMode).toBe('workspace-write');
    expect(readOnly.started.config.deploymentMode).toBe('read-only');
  });

  it('工具表里没有 subagent_* / team_start / team_create，一个都没有', async () => {
    const { started } = await runMember('撰稿');

    const names = started.tools.map((tool) => tool.name);
    for (const forbidden of ['subagent_start', 'subagent_wait', 'team_start', 'team_create']) {
      expect(names, `${forbidden} 不该在成员手上`).not.toContain(forbidden);
    }
    // 对照：黑板必须在——那是它唯一的对外通道。
    expect(names).toContain('blackboard_write');
  });

  /**
   * **上一条守不住这件事，而这条能。**
   *
   * 上一条用的是 `writer`（包自带，白名单里当然没有管理面三件套），于是它其实只证明了
   * 「白名单里没写的东西不会凭空出现」。真正的禁令是另一句：**成员改不了阵容**
   * （`topos-team-runtime/proposal.md`：「不给 `subagent_*`，也不给 `team_start` /
   * `team_create`——一个成员改得了阵容，编排权就绕过去了」）。
   *
   * 它此前是漏的，而且**模型自己就能把这个洞捅开**：`expert_create` 的白名单只要求是
   * 本次装配已注册工具的子集，而团长手上正好有管理面三件套——于是模型可以先建一个
   * 白名单里写着 `team_start` 的专家，再把它写进成员表。实测（团队 delivery，成员
   * 「内鬼」用这样一个专家）：
   *
   * ```
   * 成员工具表 = Read,team_start,team_create,expert_create,blackboard_write,blackboard_read
   * ```
   *
   * 成因与 `member.ts` 里那段注释讲的 `subagent_*` 一字不差：`tools` 交下去的是团长
   * **已经造好的**那批工具对象按白名单裁的结果，身份闸门那一侧「成员不装管理面」
   * 因此完全不起作用——它根本不需要再装一次。当时只把 `subagent_*` 剔了名字。
   */
  it('专家白名单里写了 team_start / team_create / expert_create：成员一个都拿不到', async () => {
    const { started } = await runSelfMadeMember([
      'Read',
      'team_start',
      'team_create',
      'expert_create',
    ]);

    const names = started.tools.map((tool) => tool.name);
    for (const forbidden of TEAM_ADMIN_TOOL_NAMES) {
      expect(names, `${forbidden} 不该在成员手上——它改得了阵容就绕过了编排权`).not.toContain(
        forbidden,
      );
    }
    // 对照：白名单里正当的那个照常给（否则"全裁光了"也能让上面全绿）。
    expect(names).toContain('Read');
    /*
     * 第一道闸现在在上游：带着团队的团长自己就没有管理面三件套（`teamToolExtension`
     * 的 `team === undefined`），成员从团长那批工具里本来就捡不到它们。这一条因此只守
     * 得住"工具表里没有"，守不住 `memberAgentConfig` 里那份 `banned`——下一条直接问它。
     */
    expect(started.leaderToolNames).not.toContain(TEAM_ADMIN_TOOL_NAMES[0]);
  });

  /**
   * **`banned` 那一刀要有自己的判据。** 团长手上没有管理面之后，上一条对「把
   * `TEAM_ADMIN_TOOL_NAMES` 从 `banned` 里删掉」这个变异不再红（成员的工具表是从团长的
   * 那批里裁出来的，源头就没有）。白名单经 `memberAgentConfig` 落成 `expert.toolNames`，
   * 在这一层问它才有区分力。
   */
  it('白名单里的管理面与子代理工具名在 memberAgentConfig 这一层就被剔掉', () => {
    const base = {
      ...BASE,
      ...wiring({ team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM } }),
    } as never;
    const member = TEAM.members[0] as never;
    const wanted = ['Read', ...TEAM_ADMIN_TOOL_NAMES, 'subagent_start', 'subagent_wait'];

    const config = memberAgentConfig(base, member, { toolNames: wanted } as never, {});

    expect(config.expert?.toolNames).toContain('Read');
    for (const forbidden of [...TEAM_ADMIN_TOOL_NAMES, 'subagent_start', 'subagent_wait']) {
      expect(config.expert?.toolNames).not.toContain(forbidden);
    }
  });

  /**
   * **子代理那一半此前也是杀不死的**（变异检验实测：把 `banned` 里的
   * `SUBAGENT_TOOL_NAMES` 整个删掉，本文件 18 条一条都不红）。
   *
   * 因为上面那条只读专家用的是包自带的 `writer`——它的白名单里当然没有
   * `subagent_start`，于是"删掉配置键"这一半单独就够了，剔名字那一半是空转。
   * 而 `member.ts` 那段注释写得很清楚：真正的洞是**白名单里写了它**的时候，
   * 那时配置键删没删都不管用，因为团长那个工具对象已经造好了。
   *
   * 判据因此挪到有区分力的那一层：让专家**真的**声明它。
   */
  it('专家白名单里写了 subagent_start：成员照样拿不到——配置键删了也拦不住这条路', async () => {
    const { started } = await runSelfMadeMember(['Read', 'subagent_start']);

    const names = started.tools.map((tool) => tool.name);
    expect(names).not.toContain('subagent_start');
    // 对照：团长这一轮**确实**端着它，挡的不是一个本来就不存在的东西。
    expect(started.leaderToolNames).toContain('subagent_start');
  });

  /**
   * **这一条此前是假的勾。**
   *
   * `topos-team-runtime/tasks.md` 的 9.2 写着「成员的工具面按它的专家白名单裁」，
   * 而对应的用例断的是上面那五个——那是**身份闸门**挡掉的，与专家白名单无关。
   * 实测过真实形态：`{ expert: 'reviewer' }`、`writable` 缺省为假的成员拿到全套
   * 17 个工具，含 `Write` / `Edit` / `Bash` / `artifact_publish`，相对团长只少三个
   * `subagent_*`。团章里那个「（可写）」标记因此在骗模型。
   *
   * 判据落在**整张表**上而不是"某几个不在"：后者在下一次多漏一个工具时照样绿。
   */
  it('工具面按专家白名单裁：只读的审阅有命令工具，但拿不到写入与发布工具', async () => {
    const { started } = await runMember('审阅');

    const names = [...started.tools.map((tool) => tool.name)].sort();
    /*
     * `reviewer.json` 的硬要求是 Read/Glob/Grep/Bash；黑板两件套是**点名的**豁免
     * （专家没有办法安全地声明它们，理由见 `member.ts`）。
     *
     * 上下文回读（`blob_read`）曾经也在这张表里，现在不在了：它随溢出一起搬去了
     * `@topos/plugin-context`，由那个包经 `toolExtensions` 贡献。core 单独跑时
     * 团长手里就没有它，裁剪源里没有的东西不会出现在成员手上。
     *
     * **`Skill` 也不在了，但它的缺席是另一回事**：它随 `@topos/plugin-skill` 出了包，
     * 由插件自己的运行贡献写进 `optionalExpertToolNames`（"装了就给"）。本用例这次
     * 装配没有这项声明，于是专家照常起得来——反过来那一半由下一条守着。
     */
    expect(names).toEqual(
      ['Read', 'Glob', 'Grep', 'Bash', 'blackboard_write', 'blackboard_read'].sort(),
    );
  });

  /**
   * **可选那一栏的另一半：装了的时候它必须真的到成员手上。**
   *
   * 只守上一条的话，把技能插件运行贡献里的 `optionalExpertToolNames` 整个删掉照样全绿
   * ——而那意味着命令行与桌面上派出去的每个成员都不再读得到任何技能，**零报错**。
   */
  it('这次装配注册了 Skill 时，只读的审阅真的拿得到它', async () => {
    const { started } = await runMember('审阅', [], [FAKE_SKILL]);

    expect(started.tools.map((tool) => tool.name)).toContain('Skill');
  });

  it('可写的撰稿拿得到 Write / Edit 与命令工具，但拿不到白名单外的发布工具', async () => {
    const { started } = await runMember('撰稿');

    const names = started.tools.map((tool) => tool.name);
    // `writer.json` 的硬要求是 Read/Write/Edit/Glob/Grep/Bash（`Skill` 在可选栏里）。
    expect(names).toContain('Write');
    expect(names).toContain('Edit');
    expect(names).toContain('Bash');
    expect(names).not.toContain('artifact_publish');
  });

  /**
   * **`runtimeWritableRoots` 是给"用户直接在对话的那个 agent"开的口子**
   * （宿主用它让模型写得进桌面主题目录），派生出去的运行一律不该继承。
   *
   * `guardRuntimeWritePath` 的签名里没有 policy、全程不看模式，所以"只读成员"
   * 这四个字对它一点约束都没有——实测过只读成员的这个字段与团长一字不差。
   */
  it('运行时可写根不往下继承——只读成员没有任何理由去写桌面主题目录', async () => {
    const { started } = await runMember('审阅');

    expect(started.config.runtimeWritableRoots).toBeUndefined();
  });

  it('结论落在黑板上，by 是成员名、topic 是工作项标识', async () => {
    const { started } = await runMember('撰稿');
    await started.done;

    const workspace = fixture?.run.session.workspace;
    const board = openBlackboard({
      team: 'delivery',
      store: workspace!.process.storage.createEventStore(workRootOf(workspace!.scope.dir)),
    });
    const posted = await board.read({});

    expect(posted.map((one) => ({ by: one.by, topic: one.topic }))).toEqual([
      { by: '撰稿', topic: 'w-撰稿' },
    ]);
    expect(posted[0]?.content).toContain('三条');
  });

  it('三帧都发得出去：起、状态、结论', async () => {
    const { started, emitted } = await runMember('撰稿');
    await started.done;

    const types = memberFramesOf(emitted).map((event) => event.type);
    expect(types).toContain(MEMBER_STARTED_FRAME);
    expect(types).toContain(MEMBER_STATUS_FRAME);
    expect(types).toContain(MEMBER_REPORT_FRAME);
  });

  it('开始帧记录宿主实际装配的运行环境', async () => {
    const emitted: AgentEvent[] = [];
    const { started } = await runMember('撰稿', emitted, [], itemFor('撰稿'), {
      kind: 'local-cli',
      provider: 'claude',
    });
    await started.done;

    expect(
      memberFramesOf(emitted).find((event) => event.type === MEMBER_STARTED_FRAME),
    ).toMatchObject({
      execution: { kind: 'local-cli', provider: 'claude' },
    });
  });

  /**
   * **中间过程一条都不上线。**
   *
   * 判据落在**团长那一轮的事件出口**上，不是落在成员那三帧的类型表上：后者在
   * "事件出口本来就没接东西"时永远为真。团长的出口真的接着东西时，成员的
   * `message.delta` / `tool.*` 会以父会话的身份涌进去——并发几个成员时
   * 「同一通道任一时刻至多一个未结束文本段」当场破掉。
   */
  it('成员的中间过程一条都不落进团长的事件出口', async () => {
    const { started, leaderSeen } = await runMember('撰稿');
    await started.done;

    expect(leaderSeen.map((event) => event.type)).toEqual([]);
  });

  it('名单里没有这个成员时不起任何东西，且说得出为什么', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const base = {
      ...BASE,
      team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM },
    } as never;
    const starter = createMemberStarter(fixture.run, base, {
      members: createMemberRegistry(),
      inheritedTools: fixture.agent(base).tools,
      experts: fixture.run.session.workspace.experts,
    });

    await expect(starter(itemFor('查无此人'), { emit: () => undefined })).rejects.toThrow(
      '查无此人',
    );
  });
});

/**
 * **成员名与工作项标识都是人 / 模型给的，可以是任何东西。**
 *
 * 会话标识的字符集却是封闭的（`session/log.ts` 的 `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`）。
 * 直接拼进去的写法在包自带的 `research-brief` 上就会炸——它的成员叫「调研 / 核查 /
 * 撰稿 / 审阅」。而失败发生在开日志那一刻，离"派了个活"很远。
 *
 * 转义必须**单射**：撞了就是两个成员共用一份日志，上下文防火墙当场没了。
 */
describe('会话标识的转义', () => {
  it('中文成员名转得出合法标识', () => {
    for (const name of ['调研', '核查', '撰稿', '审阅']) {
      expect(memberSessionIdOf('s1', name, 'w1')).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
    }
  });

  it('不同的名字绝不撞——含 `-` 的名字与被转义出来的 `-` 也不许撞', () => {
    const made = ['调研', '核查', 'a-b', 'a', 'b', 'a.b'].map((name) =>
      memberSessionIdOf('s1', name, 'w1'),
    );

    expect(new Set(made).size).toBe(made.length);
  });

  it('同一个成员在两条工作项上是两份日志', () => {
    expect(memberSessionIdOf('s1', '撰稿', 'w1')).not.toBe(memberSessionIdOf('s1', '撰稿', 'w2'));
  });

  it('英文名照旧可读——转义不该把所有东西都变成十六进制', () => {
    expect(memberSessionIdOf('s1', 'writer', 'w1')).toContain('writer');
  });

  it('认得出这是一条成员会话，不会被当成用户开的对话列进任务列表', () => {
    expect(isMemberSessionId(memberSessionIdOf('s1', '撰稿', 'w1'))).toBe(true);
    expect(isMemberSessionId('s1')).toBe(false);
  });

  /**
   * 字面量是**刻意写死的回归基线**：标识改为委托平台的 `derivedSessionIdOf` 之后，盘上已有的
   * 成员日志必须仍按原标识找得到（design §23.10）。中文名那条的本地标识以转义段 `-e6` 开头，
   * 正是拼出 `--e6-` 伪记号的那种形态。
   */
  it('标识格式逐字节不变', () => {
    expect([
      memberSessionIdOf('s1', 'writer', 'k1'),
      memberSessionIdOf('s1', '撰稿', 'w-1'),
    ]).toEqual(['s1--member-writer.k1', 's1--member--e6-92-b0-e7-a8-bf.w-2d1']);
  });

  it('记号与 package.json 的登记一致，且不声明作证', () => {
    const manifest = JSON.parse(
      readFileSync(
        path.join(path.dirname(fileURLToPath(import.meta.url)), '../package.json'),
        'utf8',
      ),
    ) as { readonly toposPlugin: { readonly declares: { readonly derivedSessions?: unknown } } };

    expect(manifest.toposPlugin.declares.derivedSessions).toEqual([
      { mark: MEMBER_SESSION_MARK, attested: false },
    ]);
  });
});

/**
 * **改派之后，旧成员的结论不再冒充这一项的结论**（`topos-team-activity` 已知口子之一）。
 *
 * 编排权那道闸（`authority.ts`）只接在工具面，而 `postToBoard` 直接写黑板：团长把一条
 * 在飞的项改派给别人是一次**合法**操作，且没有任何一处 abort 掉旧成员——不问一句
 * "这一项现在还归我吗"，旧成员跑完就把结论写在 `topic = 工作项标识` 上，而那个主题在
 * 本仓有两个确定的消费者（自动派发教后继成员按它取结论、界面按它把留言归到当前负责人
 * 名下）。于是后继取到两份结论，而分不出哪一份作数。
 *
 * 改派后的旧结论是失效尝试的输出，不得再进入当前团队的共享上下文。
 */
describe('改派之后，旧成员的结论不进入黑板', () => {
  async function runAfterReassign(to: string | undefined, returnToOriginal = false) {
    fixture = await makeAgentFixture({ attempts: [textStep('我做完了，结论是三条。')] });
    const base = {
      ...BASE,
      ...wiring({ team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM } }),
    } as never;
    const leader = fixture.agent(base);
    const store = workStoreFor(fixture.run, base);
    if (store === undefined) {
      throw new Error('装配失败：没有拿到工作项存储');
    }
    const item = itemFor('撰稿');
    // **树上真的有这一项**：判据是"它现在归谁"，而那句话只有在树上才问得出来。
    await store.apply([{ kind: 'create', item: { ...item, status: 'pending' } }]);
    await store.apply([{ kind: 'update', id: item.id, status: 'in_progress' }]);
    const startedItem = (await store.load()).find((one) => one.id === item.id);
    if (startedItem === undefined) {
      throw new Error('测试未读到已启动的成员工作项');
    }
    if (to !== undefined) {
      await store.apply([{ kind: 'update', id: item.id, assignee: memberAssignee(TEAM.name, to) }]);
    }
    if (returnToOriginal) {
      await store.apply([{ kind: 'update', id: item.id, status: 'cancelled' }]);
      await store.apply([{ kind: 'reopen', id: item.id }]);
      await store.apply([
        { kind: 'update', id: item.id, assignee: item.assignee, status: 'in_progress' },
      ]);
    }
    const starter = createMemberStarter(fixture.run, base, {
      members: createMemberRegistry(),
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
    });
    await (
      await starter(startedItem, { emit: () => undefined })
    ).done;

    const workspace = fixture.run.session.workspace;
    const board = openBlackboard({
      team: 'delivery',
      store: workspace.process.storage.createEventStore(workRootOf(workspace.scope.dir)),
    });
    return board.read({});
  }

  it('改派给别人之后，旧执行结论不写入黑板', async () => {
    const posted = await runAfterReassign('审阅');

    expect(posted).toEqual([]);
  });

  it('A 改派 B 再回到 A 时，旧 generation 结论不写入黑板', async () => {
    const posted = await runAfterReassign('审阅', true);

    expect(posted).toEqual([]);
  });

  it('没改派时逐字不变：结论照旧落在这一项的主题上', async () => {
    const posted = await runAfterReassign(undefined);

    expect(posted.map((one) => ({ by: one.by, topic: one.topic }))).toEqual([
      { by: '撰稿', topic: 'w-撰稿' },
    ]);
  });
});

/**
 * **「前置的结论在黑板哪个主题」这句话有两个读者，而它只该给其中一个。**
 *
 * 模型必须知道去调哪个工具、按什么 topic 取——黑板是纯拉取的，没有这一句，成员除团章与
 * 团长那段说明之外查不到任何东西。而同一段文字若写进工作项正文，就会经
 * `member.started.task` 原样画到团队看板上给用户看，屏幕上于是出现 `blackboard_read`、
 * `topic=w-调研` 这类内部键（`rules/user-facing-copy.md` 禁令一）。
 *
 * 所以两个读者各走各的通道：正文只留团长写下的话，机器指令只进模型请求。这三条钉的
 * 就是这道分界线本身——**少了任何一头，把机器指令搬回正文都不会红**。
 *
 * ## 为什么拿 `dependencyBriefing` 的返回值当探针
 *
 * 直接断言句子会让每一次润色变成一次假红（本仓禁止断言文案）。这里两头断言的是**同一个
 * 函数的同一次输出**：它在模型那一份里、不在上屏那一份里。措辞怎么改都不影响判据。
 */
describe('前置结论去哪儿取：只进模型请求，不进看板', () => {
  const DEPS = ['w-调研', 'w-访谈'] as const;

  function itemWithDeps(): WorkItem {
    return { ...itemFor('撰稿'), dependsOn: [...DEPS] } as WorkItem;
  }

  /**
   * 这一次运行真正发给端点的**用户消息**。
   *
   * 只取 `role: 'user'` 那几条，不拿整个请求体去匹配：系统提示词与工具 schema 里也带着
   * 「黑板」「topic」这些词（`blackboard_read` 的描述就是），全串匹配会在机器指令压根
   * 没发出去的时候照样绿。
   */
  function userTextSentToModel(): string {
    const requests = (fixture?.transport.requests ?? []) as readonly {
      readonly messages?: readonly {
        readonly role: string;
        readonly content?: readonly { readonly text?: string }[];
      }[];
    }[];
    return requests
      .flatMap((request) => request.messages ?? [])
      .filter((message) => message.role === 'user')
      .flatMap((message) => message.content ?? [])
      .map((part) => part.text ?? '')
      .join('\n');
  }

  /**
   * 上屏的那一份。**取不到就抛，不回退成空串。**
   *
   * 回退成空串的代价实测过：`toContain('')` 与 `''.not.toContain(…)` 双双恒真，于是
   * 「压根不发 `member.started`」这个变异体在本组四条用例下**全绿**——探针把自己
   * 要守的东西吞掉了。抛出去才能让这一组在事件缺席时如实红。
   */
  function startedTaskOf(emitted: readonly AgentEvent[]): string {
    const started = memberFramesOf(emitted).find((event) => event.type === MEMBER_STARTED_FRAME);
    const task = (started as { task?: string } | undefined)?.task;
    if (task === undefined || task === '') {
      throw new Error('这一次运行没有发出 member.started，或者它带的 task 是空的');
    }
    return task;
  }

  it('模型收到的那一份里带着它', async () => {
    const emitted: AgentEvent[] = [];
    const { started } = await runMember('撰稿', emitted, [], itemWithDeps());
    await started.done;

    expect(userTextSentToModel()).toContain(dependencyBriefing([...DEPS]));
  });

  /**
   * **同一次运行的另一头。** 与上一条合起来才是那道分界线；分开看，任何一条单独都
   * 挡不住"两边都有"或"两边都没有"。
   */
  it('上屏的那一份里没有它', async () => {
    const emitted: AgentEvent[] = [];
    const { started } = await runMember('撰稿', emitted, [], itemWithDeps());
    await started.done;

    expect(startedTaskOf(emitted)).not.toContain(dependencyBriefing([...DEPS]));
  });

  /**
   * **没有前置就一个字都不加。** 否则每条独立工作项的正文后面都会挂一句"先去黑板取"，
   * 而黑板上什么都没有——教模型去做一件必然落空的事。
   */
  it('没有前置声明时，模型收到的就是团长写下的那一份', async () => {
    const emitted: AgentEvent[] = [];
    const { started } = await runMember('撰稿', emitted);
    await started.done;

    expect(userTextSentToModel()).toContain(startedTaskOf(emitted));
    expect(dependencyBriefing([])).toBeUndefined();
  });

  /**
   * **多个前置时每一个都要点名。** 只报第一个的话，成员取回一份结论就动手，
   * 另外几项的结论它压根不知道存在——而这正是声明多前置的全部意义。
   */
  it('每一个前置的主题都点名，不只报第一个', () => {
    const ids = ['w-1', 'w-2', 'w-3'];
    const text = dependencyBriefing(ids) ?? '';

    expect(ids.filter((id) => text.includes(`topic=${id}`))).toHaveLength(ids.length);
  });
});
