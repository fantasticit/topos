/**
 * **两道闸真的接在产线那条链上了没有**（`topos-team-activity` 已知口子头两条的 Wire）。
 *
 * `work-ownership.test.ts` 证明的是两道闸**判得对**；这一份证明的是它们**真的被问到了**。
 * CLAUDE.md 把这条差别叫「Wire 未完成不算完成」，而本仓记着一个同形状的先例
 * （`orphanJobsOf` 有实现、有用例、有导出，全仓零调用者）。
 *
 * 因此这里从组合根装起：真的 `createWorkRuntime`、真的执行体注册表、真的
 * `dispatchingWorkStore`、真的工作项树、真的成员运行（只有传输层与沙箱是替身）。
 * 判据一律落在**跑完之后树上是什么**，不落在"我传了什么"。
 *
 * 两条用例各对一条口子：
 *
 *  1. 成员还在飞时团长改派 → 旧成员跑完，**终态没有落在那条已经归别人的项上**；
 *  2. 派发写成功但成员起不来 → 那一项**不再钉在进行中**。
 *
 * 第二条顺带钉住一个只有走真链路才暴露的陷阱：善后的写入发生在
 * `dispatchingWorkStore.apply` **内部**触发的回调里，而存储的写入是排队串行的
 * ——在那里同步等一次嵌套写入就是自己等自己，整条会话当场卡死。
 */
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createAgent,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type Agent,
  type AgentConfig,
  type ConfinedArgv,
  type ModelStreamChunk,
  type ModelTransport,
  type ProcessRunResult,
  type RunContext,
  type SandboxSeam,
  type TransportRequest,
} from '@topos/core';
import {
  WORK_CONFIG_KEY,
  createWorkExecutorScopeFromSlots,
  createWorkStoreFor,
  workStoreFor,
  workToolExtension,
  type WorkItem,
  type WorkStore,
  type WorkExecutorScope,
} from '@topos/plugin-work';
import {
  TEAM_CONFIG_KEY,
  createMemberRegistry,
  createTeamWorkExecutorProvider,
  memberAssignee,
  openBlackboard,
  teamToolExtension,
  teamWorkContribution,
  type MemberRegistry,
  type TeamConfig,
  type TeamRuntimeConfig,
} from '@topos/plugin-team';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  charter: '把这一稿交出去。',
  leader: 'planner',
  members: [
    { name: '撰稿', expert: 'writer' },
    { name: '核查', expert: 'writer' },
  ],
};

const homes: string[] = [];
const disposers: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) {
    await dispose();
  }
  await Promise.all(
    homes.splice(0).map((home) => rm(home, { recursive: true, force: true, maxRetries: 3 })),
  );
});

/**
 * 一条**卡在模型调用上**的传输层：请求到了先停住，直到调用方放行。
 *
 * 这是"成员还在飞"这个状态的唯一可靠制造方式——固定墙钟 sleep 在慢机器上是 flaky、
 * 在快机器上是白等（`rules/coding-standards.md` §1.7）。
 */
interface Gated extends ModelTransport {
  arrived(): Promise<void>;
  open(text: string): void;
}

function gatedTransport(): Gated {
  let seen = 0;
  let release: (text: string) => void = () => undefined;
  const gate = new Promise<string>((resolve) => {
    release = resolve;
  });
  const waiters: (() => void)[] = [];
  return {
    id: 'gated',
    arrived(): Promise<void> {
      return seen > 0
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            waiters.push(resolve);
          });
    },
    open(text: string): void {
      release(text);
    },
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      seen += 1;
      for (const notify of waiters.splice(0)) {
        notify();
      }
      const text = await gate;
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 只报告事实的假沙箱：包装成一条"什么都没做"的 argv。 */
const FAKE_SANDBOX: SandboxSeam = {
  confine(argv: readonly string[]): ConfinedArgv {
    return {
      backend: 'fake',
      argv: ['fake-confine', ...argv],
      enforcement: 'full',
      denialSignatures: ['Operation not permitted'],
      runnerFailureRules: [],
    };
  },
};

const FAKE_RUNNER = {
  run: (): Promise<ProcessRunResult> =>
    Promise.resolve({
      exitCode: 0,
      stdout: '',
      stderr: '',
      timedOut: false,
      outputTruncated: false,
    }),
};

interface Bench {
  readonly run: RunContext;
  readonly transport: Gated;
  readonly runtime: WorkExecutorScope;
  readonly members: MemberRegistry;
  /** 派发层与发布层都包过的**那一份**（产线上执行体与收尾器用的就是它）。 */
  readonly store: WorkStore;
  readonly problems: string[];
  readonly config: AgentConfig;
}

/**
 * 从组合根装起。**`experts` 那一格由调用方决定给不给**——不给即"派发写成功、成员
 * 起不来"，那正是第二条口子的产线形态（实测过：随仓预制的专家团搬进专家包之后，
 * 团队成员的专家只存在于包贡献的那一层）。
 */
async function makeBench(options: { readonly withExperts: boolean }): Promise<Bench> {
  // mkdtemp 之后 realpath：macOS 的 tmpdir 是软链，不解析的话边界判定测的就不是边界。
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-reassign-')));
  homes.push(home);
  const transport = gatedTransport();
  const process = createProcessContext({
    home,
    sandbox: FAKE_SANDBOX,
    runner: FAKE_RUNNER,
    searchRunner: FAKE_RUNNER,
    transport,
  });
  const workspace = await openWorkspaceContext(process, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  const run = beginRun(session, { runId: 'r1' });
  fs.mkdirSync(workspace.scope.root, { recursive: true });
  disposers.push(() => {
    run.dispose();
    workspace.dispose();
    process.dispose();
  });

  const members = createMemberRegistry();
  const problems: string[] = [];
  const team: TeamRuntimeConfig = {
    actor: { team: TEAM.name, role: 'leader' },
    config: TEAM,
    execution: {},
    ...(options.withExperts ? { experts: workspace.experts } : {}),
  };
  const baseConfig: AgentConfig = {
    modelName: 'topos-test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    transport,
    retry: { baseDelayMs: 0, sleep: async () => {} },
    events: (event) => {
      if (event.type === 'notice') {
        problems.push(event.message);
      }
    },
    extensions: {
      [WORK_CONFIG_KEY]: {
        // **裸的那一份**：`workStoreFor` 会在它外面包发布层与派发层，而执行体注册表
        // 必须接在派发层上——直接把包过的塞回去就成了一个自己派自己的环。
        store: createWorkStoreFor(run),
        ...teamWorkContribution(team),
      },
      [TEAM_CONFIG_KEY]: team,
    },
    toolExtensions: [workToolExtension(), teamToolExtension()],
  } as AgentConfig;
  const runtime = await createWorkExecutorScopeFromSlots(
    {
      consumers: () => [
        {
          owner: { id: '@topos/plugin-team', version: '0.0.1', generation: 1 },
          value: () => createTeamWorkExecutorProvider(() => members),
          release() {},
        },
      ],
    },
    { run, config: baseConfig, onStalled: () => undefined },
  );
  disposers.push(() => runtime.close());
  const config: AgentConfig = {
    ...baseConfig,
    extensions: {
      ...baseConfig.extensions,
      [WORK_CONFIG_KEY]: {
        ...(baseConfig.extensions?.[WORK_CONFIG_KEY] as object),
        executorAccess: runtime.registry,
      },
    },
  };

  const agent: Agent = createAgent(run, config);
  runtime.ready(agent, config);
  const store = workStoreFor(run, config);
  if (store === undefined) {
    throw new Error('装配失败：没有拿到工作项存储');
  }
  return { run, transport, runtime, members, store, problems, config };
}

/** 挡到条件成立。轮询 tick，**不是"睡 N 毫秒然后直接断言"**。 */
async function until<T>(probe: () => Promise<T | undefined> | T | undefined): Promise<T> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error('等到超时：条件一直没成立');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function itemOf(store: WorkStore, id: string): Promise<WorkItem | undefined> {
  return (await store.load()).find((item) => item.id === id);
}

async function seed(store: WorkStore, id: string, member: string): Promise<void> {
  const created = await store.apply([
    {
      kind: 'create',
      item: {
        id,
        title: `${id} 这一项`,
        status: 'pending',
        scope: 'session',
        assignee: memberAssignee(TEAM.name, member),
        origin: { kind: 'model' },
      } as WorkItem,
    },
  ]);
  expect(created.ok).toBe(true);
}

describe('改派之后，旧成员那条收尾写不进树', () => {
  it('成员还在飞时改派 A→B：A 跑完，那一项仍归 B 且没被写成终态', async () => {
    const bench = await makeBench({ withExperts: true });
    await seed(bench.store, 'w1', '撰稿');

    // 推进到进行中 → 派发层把活交给成员执行体 → 成员卡在模型调用上。
    const entered = await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);
    expect(entered.ok).toBe(true);
    await bench.transport.arrived();
    expect(bench.members.inFlight().map((one) => one.workId)).toEqual(['w1']);

    // 团长改派。**这是一次合法操作**，且没有任何一处会掐掉「撰稿」。
    const moved = await bench.store.apply([
      { kind: 'update', id: 'w1', assignee: memberAssignee(TEAM.name, '核查') },
    ]);
    expect(moved.ok).toBe(true);

    bench.transport.open('我这边的结论是三条。');
    // 判据落在树上，因此要等到那条路真的走完——它经 `.then` + 一次读盘，比成员收场晚。
    const said = await until(() => (bench.problems.length > 0 ? bench.problems[0] : undefined));

    const after = await itemOf(bench.store, 'w1');
    /*
     * **两条一起断言，缺一不可**：只断言"不是 done"的话，一个把它写成 `failed` 的
     * 实现照样绿；只断言归属的话，一个把状态写成终态但没动 assignee 的实现照样绿。
     */
    expect(after?.status).toBe('in_progress');
    expect(after?.assignee).toEqual(memberAssignee(TEAM.name, '核查'));
    // 不许静默：用户要读得到"上一位的结果为什么没算数"，且那句话里得有这一项。
    expect(said).toContain('w1');
    expect(said).toContain('撰稿');
  }, 30_000);

  it('同一次改派下，旧成员的结论不再占用这一项的黑板主题', async () => {
    const bench = await makeBench({ withExperts: true });
    await seed(bench.store, 'w1', '撰稿');
    await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);
    await bench.transport.arrived();
    await bench.store.apply([
      { kind: 'update', id: 'w1', assignee: memberAssignee(TEAM.name, '核查') },
    ]);

    bench.transport.open('我这边的结论是三条。');
    await until(() => (bench.problems.length > 0 ? bench.problems[0] : undefined));

    const blackboard = openBlackboard({
      team: TEAM.name,
      store: bench.run.session.workspace.process.storage.createEventStore(
        bench.run.session.workspace.scope.paths.work,
      ),
    });
    const posted = await blackboard.read({});
    /*
     * **判据是"主题不是 w1"**，不是"一条都没有"：那条结论是真的做出来的，扔掉它等于
     * 用一次静默的丢失换一次静默的污染。它换了主题，于是成员执行体在起跑时教后继去读的
     * `topic=w1`（`member.ts` 的 `dependencyBriefing`）取不到它。
     */
    expect(posted.length).toBe(1);
    expect(posted[0]?.by).toBe('撰稿');
    expect(posted[0]?.topic).not.toBe('w1');
    expect(posted[0]?.topic).toContain('w1');
  }, 30_000);

  it('没改派时一切照旧：结论落在这一项的主题上，终态照常写回', async () => {
    const bench = await makeBench({ withExperts: true });
    await seed(bench.store, 'w1', '撰稿');
    await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);
    await bench.transport.arrived();
    bench.transport.open('我这边的结论是三条。');

    const after = await until(async () => {
      const found = await itemOf(bench.store, 'w1');
      return found?.status === 'done' ? found : undefined;
    });

    expect(after.status).toBe('done');
    expect(bench.problems).toEqual([]);
    const blackboard = openBlackboard({
      team: TEAM.name,
      store: bench.run.session.workspace.process.storage.createEventStore(
        bench.run.session.workspace.scope.paths.work,
      ),
    });
    expect((await blackboard.read({})).map((one) => one.topic)).toEqual(['w1']);
  }, 30_000);
});

describe('派发写成功、成员起不来：那一项不再钉在进行中', () => {
  it('起不来的项被记成失败，同层的下一项因此推得动', async () => {
    // 不给 `experts`：这正是产线上那种"写成功、起不来"（实测过的那一种）。
    const bench = await makeBench({ withExperts: false });
    await seed(bench.store, 'w1', '撰稿');
    await seed(bench.store, 'w2', '核查');

    const entered = await bench.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);
    // **写入本身是成功的**：`dispatch.ts` 那条裁决没被推翻，善后是另一件事。
    expect(entered.ok).toBe(true);

    const after = await until(async () => {
      const found = await itemOf(bench.store, 'w1');
      return found?.status === 'failed' ? found : undefined;
    });
    /*
     * **判「有没有说出原因」，不判它说了什么。**
     *
     * 这一行原本 `toContain('专家来源')`——改名那一轮把产品里那句话换成了
     * 「Agent 来源」，它当场红。断言文案本来就违 `topos/no-presentation-assertion`
     * 的精神：措辞是会改的，而这条用例真正要守的是**终态带着一个说得出口的原因**，
     * 不是某几个字。
     */
    expect((after.terminalReason ?? '').trim().length).toBeGreaterThan(0);

    /*
     * **同层名额真的让开了才算数。** 只断言状态变了的话，一个把它写成别的非终态的
     * 实现照样绿，而同层其余项仍旧被 `busySibling` 钉着——那才是这条口子真正的伤害。
     */
    const next = await bench.store.apply([{ kind: 'update', id: 'w2', status: 'in_progress' }]);
    expect(next.ok).toBe(true);

    // 报警要说得出它现在是什么状态，否则用户会照着一句过期的话去手动关它。
    expect(bench.problems.join('\n')).toContain('任务列表');
  }, 30_000);
});
