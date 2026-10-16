/**
 * tasks §2：子代理的**生命周期账本**——谁在飞、深度多少、谁能掐、掐完什么终态、
 * 崩了怎么交代、重启后怎么认孤儿。
 *
 * 两条刻意的做法：
 *
 *  1. **不用替身存储**。用真的 `createWorkStore` + 真的 `applyWorkOperation`，跑在真的
 *     临时目录上。本节最要紧的性质是「枚举从存储读，进程重启后整棵树仍列得出来」，
 *     而共享一个内存 Map 的替身恰恰把这条性质测没了——它证明的只是"两个实例指着同一个
 *     对象"。用例里换实例的做法是**新开一个 `WorkStore`**（新的 event store 对象），
 *     让它重新读盘。
 *  2. **执行侧用替身**。跑循环是主持人（§5）的活，本层只吃一个注入的启动函数。
 *     但替身不是"记一下我被调用过"：测中断时用的替身**真的在滴答**，断言的是滴答停了。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import {
  createSubagentRegistry,
  type SubagentLaunch,
  type SubagentLaunchOutcome,
  type SubagentLauncher,
  type SubagentRegistry,
} from '@/registry';
import {
  subagentAssignee,
  DEFAULT_MAX_SUBAGENT_DEPTH,
  SUBAGENT_ASSIGNEE_KIND,
  SubagentError,
  type SubagentReport,
  type SubagentSpec,
} from '@/types';
import { createWorkStore } from '@topos/plugin-work';
import { applyWorkOperation, ORPHAN_RECLAIM_MARKER, reclaimOrphanWork } from '@topos/plugin-work';
import type { WorkItem, WorkStore } from '@topos/plugin-work';

// ── 脚手架 ────────────────────────────────────────────────────────────────

const roots: string[] = [];
const intervals: ReturnType<typeof setInterval>[] = [];

afterEach(async () => {
  for (const timer of intervals.splice(0)) {
    clearInterval(timer);
  }
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-subagent-'));
  roots.push(root);
  return root;
}

/** 开一个**全新的** WorkStore：新的 event store 对象，只能靠读盘拿到既有记录。 */
function openStore(root: string): WorkStore {
  return createWorkStore({
    session: {
      sessionId: 'sess-1',
      streamId: 'sess-1',
      store: createLocalEventStore({
        root: path.join(root, 'session-work'),
      }) as EventStore<unknown>,
    },
    workspaceStore: createLocalEventStore({ root }) as EventStore<unknown>,
    applyOperation: applyWorkOperation,
  });
}

interface Ctl {
  readonly aborts: (string | undefined)[];
  settle(outcome: SubagentLaunchOutcome): void;
  fail(error: unknown): void;
  /** 装死：收到 abort 也不收尾。用来测中断宽限期。 */
  deaf: boolean;
}

interface Fake {
  readonly launch: SubagentLauncher;
  readonly started: string[];
  of(id: string): Ctl;
}

/** 可手动收尾的启动函数替身。 */
function controllable(options: { readonly throwOnStart?: Error } = {}): Fake {
  const ctls = new Map<string, Ctl>();
  const started: string[] = [];
  const launch: SubagentLauncher = (spec: SubagentSpec): SubagentLaunch => {
    if (options.throwOnStart !== undefined) {
      throw options.throwOnStart;
    }
    started.push(spec.id);
    let settle!: (outcome: SubagentLaunchOutcome) => void;
    let fail!: (error: unknown) => void;
    const done = new Promise<SubagentLaunchOutcome>((resolve, reject) => {
      settle = resolve;
      fail = reject;
    });
    const ctl: Ctl = { aborts: [], settle, fail, deaf: false };
    ctls.set(spec.id, ctl);
    const handle: SubagentLaunch = {
      done,
      abort(reason?: string): void {
        ctl.aborts.push(reason);
        if (!ctl.deaf) {
          settle({ ok: false, reason: reason ?? '被中断' });
        }
      },
    };
    return handle;
  };
  return {
    launch,
    started,
    of(id: string): Ctl {
      const ctl = ctls.get(id);
      if (ctl === undefined) {
        throw new Error(`没有起过 ${id}`);
      }
      return ctl;
    },
  };
}

interface Harness {
  readonly registry: SubagentRegistry;
  readonly reports: SubagentReport[];
}

function makeRegistry(
  store: WorkStore,
  launch: SubagentLauncher,
  overrides: {
    readonly lifecycleId?: string;
    readonly maxDepth?: number;
    readonly baseDepth?: number;
    readonly authorities?: readonly ('parent' | 'user')[];
    readonly interruptGraceMs?: number;
  } = {},
): Harness {
  const reports: SubagentReport[] = [];
  const registry = createSubagentRegistry({
    store,
    launch,
    lifecycleId: overrides.lifecycleId ?? 'life-1',
    ...(overrides.maxDepth === undefined ? {} : { maxDepth: overrides.maxDepth }),
    ...(overrides.baseDepth === undefined ? {} : { baseDepth: overrides.baseDepth }),
    ...(overrides.authorities === undefined ? {} : { authorities: overrides.authorities }),
    ...(overrides.interruptGraceMs === undefined
      ? {}
      : { interruptGraceMs: overrides.interruptGraceMs }),
    onSettled: (report) => {
      reports.push(report);
    },
  });
  return { registry, reports };
}

function spec(id: string, extra: Partial<SubagentSpec> = {}): SubagentSpec {
  return { id, expert: 'researcher', task: `任务 ${id}`, ...extra };
}

/** 抓拒绝码。断言码而不是断言文案——文案改一次措辞，用例就该继续成立。 */
async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof SubagentError ? error.code : `非 SubagentError：${String(error)}`;
  }
  return '没有抛错';
}

async function messageOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return '';
}

async function waitFor(check: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error('等待超时');
    }
    await sleep(5);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── 1. 枚举从存储读 ───────────────────────────────────────────────────────

describe('持久枚举', () => {
  it('换一个实例重新读盘，整棵后代树仍列得出来', async () => {
    const root = await makeRoot();
    const fake = controllable();
    // 三层深：缺省上限只有两层，这里要测的是枚举而不是上限，把上限放开。
    const first = makeRegistry(openStore(root), fake.launch, { maxDepth: 3 });

    await first.registry.start(spec('s1'));
    await first.registry.start(spec('s1a', { parentId: 's1' }));
    await first.registry.start(spec('s1a1', { parentId: 's1a' }));

    // 换实例：新的 WorkStore、新的 registry、连启动函数替身都换一个（进程内缓存在这里
    // 全部作废）。仍要列得出整棵树。
    const second = makeRegistry(openStore(root), controllable().launch);
    const all = await second.registry.descendants();

    expect(all.map((record) => record.id)).toEqual(['s1', 's1a', 's1a1']);
    expect(all.map((record) => record.depth)).toEqual([1, 2, 3]);
    expect(all.every((record) => record.status === 'running')).toBe(true);
    expect(all.map((record) => record.expert)).toEqual(['researcher', 'researcher', 'researcher']);
    // 任务正文也是账本的一部分：重启后没人再记得当时问的是什么。
    expect(all[0]?.task).toBe('任务 s1');

    const under = await second.registry.descendants('s1');
    expect(under.map((record) => record.id)).toEqual(['s1a', 's1a1']);
  });

  it('枚举只认子代理执行者，父链上的 self 项不混进来', async () => {
    const root = await makeRoot();
    const store = openStore(root);
    await seed(store, { id: 'plan', status: 'pending' });
    const harness = makeRegistry(store, controllable().launch);

    await harness.registry.start(spec('s1', { parentId: 'plan' }));

    const listed = await makeRegistry(openStore(root), controllable().launch, {
      maxDepth: 2,
    }).registry.descendants();
    expect(listed.map((record) => record.id)).toEqual(['s1']);
  });
});

/** 直接往树上塞一条工作项（模拟别处建的项 / 上一个进程留下的记录）。 */
async function seed(
  store: WorkStore,
  patch: Partial<WorkItem> & { readonly id: string },
): Promise<void> {
  const item: WorkItem = {
    title: `项 ${patch.id}`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    ...patch,
  };
  const result = await store.apply([{ kind: 'create', item }]);
  if (!result.ok) {
    throw new Error(`塞不进去：${result.message}`);
  }
}

// ── 2. 深度上限 ───────────────────────────────────────────────────────────

describe('深度上限', () => {
  it('已达上限者再起子代理被拒，理由里有数字', async () => {
    const root = await makeRoot();
    const harness = makeRegistry(openStore(root), controllable().launch, { maxDepth: 2 });

    await harness.registry.start(spec('s1'));
    await harness.registry.start(spec('s2', { parentId: 's1' }));

    expect(DEFAULT_MAX_SUBAGENT_DEPTH).toBe(1);
    const failing = harness.registry.start(spec('s3', { parentId: 's2' }));
    expect(await codeOf(failing)).toBe('depth-exceeded');
    // 上一句已经把 promise 消费掉了，这里重新造一个来看文案。
    const message = await messageOf(harness.registry.start(spec('s3', { parentId: 's2' })));
    expect(message).toContain('3');
    expect(message).toContain('2');

    // 被拒的那一次**一条记录都没落盘**：留一条 pending 的残骸等于账本里多一个幽灵。
    const listed = await makeRegistry(
      openStore(root),
      controllable().launch,
    ).registry.descendants();
    expect(listed.map((record) => record.id)).toEqual(['s1', 's2']);
  });

  it('深度按子代理链算，不是按工作项树的层数算', async () => {
    const root = await makeRoot();
    const store = openStore(root);
    // 一条三层深的 self 链：模型自己把待办分了三层，这不该消耗任何子代理预算。
    await seed(store, { id: 'a' });
    await seed(store, { id: 'b', parentId: 'a' });
    await seed(store, { id: 'c', parentId: 'b' });
    const harness = makeRegistry(store, controllable().launch);

    const running = await harness.registry.start(spec('s1', { parentId: 'c' }));

    expect(running.depth).toBe(1);
    expect(await harness.registry.depthOf('s1')).toBe(1);
  });

  it('派生会话里的账本从本运行自己的深度起数：已在第 1 层的运行只能再派一层', async () => {
    const root = await makeRoot();
    const harness = makeRegistry(openStore(root), controllable().launch, {
      maxDepth: 2,
      baseDepth: 1,
    });

    const first = await harness.registry.start(spec('s1'));

    expect(first.depth).toBe(2);
    expect(await harness.registry.depthOf('s1')).toBe(2);
    expect(await codeOf(harness.registry.start(spec('s2', { parentId: 's1' })))).toBe(
      'depth-exceeded',
    );
  });

  it('上限可调；调到 1 时孙代理就起不来', async () => {
    const root = await makeRoot();
    const harness = makeRegistry(openStore(root), controllable().launch, { maxDepth: 1 });

    await harness.registry.start(spec('s1'));

    expect(await codeOf(harness.registry.start(spec('s2', { parentId: 's1' })))).toBe(
      'depth-exceeded',
    );
  });
});

// ── 3. 中断权限 ───────────────────────────────────────────────────────────

describe('中断权限', () => {
  it('无权方的中断被拒，且记录仍在飞', async () => {
    const root = await makeRoot();
    const fake = controllable();
    const harness = makeRegistry(openStore(root), fake.launch, { authorities: ['user'] });
    await harness.registry.start(spec('s1'));

    expect(await codeOf(harness.registry.interrupt('s1', 'parent'))).toBe('interrupt-forbidden');

    expect(fake.of('s1').aborts).toEqual([]);
    const listed = await harness.registry.descendants();
    expect(listed[0]?.status).toBe('running');
  });

  it('枚举之外的角色一律无权（未来多一种调用方不会默认获得中断权）', async () => {
    const root = await makeRoot();
    const harness = makeRegistry(openStore(root), controllable().launch);
    await harness.registry.start(spec('s1'));

    const rogue = harness.registry.interrupt('s1', 'plugin' as 'user');
    expect(await codeOf(rogue)).toBe('interrupt-forbidden');
  });

  it('有权方中断后以 interrupted 收尾，与 failed 分开', async () => {
    const root = await makeRoot();
    const harness = makeRegistry(openStore(root), controllable().launch);
    await harness.registry.start(spec('s1'));

    expect(await harness.registry.interrupt('s1', 'user', '用户叫停')).toBe(true);

    const record = (await harness.registry.descendants())[0];
    expect(record?.status).toBe('interrupted');
    expect(record?.status).not.toBe('failed');
    expect(record?.reason).toContain('用户叫停');
    expect(harness.reports.map((report) => report.status)).toEqual(['interrupted']);
    // 落到工作项上也必须是"取消"而不是"失败"——重试策略据此分流。
    const item = (await openStore(root).load()).find((entry) => entry.id === 's1');
    expect(item?.status).toBe('cancelled');
  });

  it('中断一个已收尾的子代理是幂等的假，不是错误', async () => {
    const root = await makeRoot();
    const fake = controllable();
    const harness = makeRegistry(openStore(root), fake.launch);
    await harness.registry.start(spec('s1'));
    fake.of('s1').settle({ ok: true, summary: '完事' });
    await waitFor(() => harness.reports.length === 1);

    expect(await harness.registry.interrupt('s1', 'user')).toBe(false);
    // 而中断一个根本不存在的标识是调用方的错，必须炸——返回 false 会把"打错标识"
    // 与"它刚好跑完了"混成同一件事。
    expect(await codeOf(harness.registry.interrupt('nope', 'user'))).toBe('subagent-not-found');
  });
});

// ── 4. 中断后真的停了 ─────────────────────────────────────────────────────

describe('中断真的把它停了', () => {
  /** 一个**真的在滴答**的替身：不 abort 它就一直跑。 */
  function ticking(options: { readonly deaf?: boolean } = {}) {
    const state = { ticks: 0, aborts: 0 };
    const launch: SubagentLauncher = (): SubagentLaunch => {
      let settle!: (outcome: SubagentLaunchOutcome) => void;
      const done = new Promise<SubagentLaunchOutcome>((resolve) => {
        settle = resolve;
      });
      const timer = setInterval(() => {
        state.ticks += 1;
      }, 2);
      intervals.push(timer);
      return {
        done,
        abort(reason?: string): void {
          state.aborts += 1;
          if (options.deaf === true) {
            return;
          }
          clearInterval(timer);
          settle({ ok: false, reason: reason ?? '被中断' });
        },
      };
    };
    return { launch, state };
  }

  it('滴答停了、abort 真被调用了', async () => {
    const root = await makeRoot();
    const fake = ticking();
    const harness = makeRegistry(openStore(root), fake.launch, { interruptGraceMs: 100 });
    await harness.registry.start(spec('s1'));
    await waitFor(() => fake.state.ticks > 2);

    await harness.registry.interrupt('s1', 'user');

    expect(fake.state.aborts).toBe(1);
    const frozen = fake.state.ticks;
    await sleep(40);
    // 记录标成终态但循环还在跑，正是这条要挡的事故形态。
    expect(fake.state.ticks).toBe(frozen);
  });

  it('装死的循环也逃不掉终态：宽限期到点后强制收尾，不留永远在飞的记录', async () => {
    const root = await makeRoot();
    const fake = ticking({ deaf: true });
    const harness = makeRegistry(openStore(root), fake.launch, { interruptGraceMs: 30 });
    await harness.registry.start(spec('s1'));

    expect(await harness.registry.interrupt('s1', 'user')).toBe(true);

    const record = (await harness.registry.descendants())[0];
    expect(record?.status).toBe('interrupted');
    expect(record?.reason).toContain('宽限期');
    expect(fake.state.aborts).toBe(1);
  });
});

// ── 5. 崩溃有交代 ─────────────────────────────────────────────────────────

describe('崩了有交代', () => {
  it('启动函数当场抛错：记录是 failed 带原因，不是永远 running', async () => {
    const root = await makeRoot();
    const boom = new Error('起不来：模型档位没配');
    const harness = makeRegistry(openStore(root), controllable({ throwOnStart: boom }).launch);

    await expect(harness.registry.start(spec('s1'))).rejects.toThrow('起不来');

    const record = (
      await makeRegistry(openStore(root), controllable().launch).registry.descendants()
    )[0];
    expect(record?.status).toBe('failed');
    expect(record?.reason).toContain('模型档位没配');
    expect(harness.registry.list()).toEqual([]);
  });

  it('跑到一半炸了（done 被 reject）：failed 带原因', async () => {
    const root = await makeRoot();
    const fake = controllable();
    const harness = makeRegistry(openStore(root), fake.launch);
    await harness.registry.start(spec('s1'));

    fake.of('s1').fail(new Error('端点 502'));
    await waitFor(() => harness.reports.length === 1);

    expect(harness.reports[0]?.status).toBe('failed');
    expect(harness.reports[0]?.reason).toContain('502');
    const record = (await openStore(root).load()).find((entry) => entry.id === 's1');
    expect(record?.status).toBe('failed');
  });

  it('自己报告失败（done 返回 ok:false）：同样是 failed 带原因', async () => {
    const root = await makeRoot();
    const fake = controllable();
    const harness = makeRegistry(openStore(root), fake.launch);
    await harness.registry.start(spec('s1'));

    fake.of('s1').settle({ ok: false, reason: '预算耗尽' });
    await waitFor(() => harness.reports.length === 1);

    expect(harness.reports[0]?.status).toBe('failed');
    expect(harness.reports[0]?.reason).toBe('预算耗尽');
  });

  it('正常收尾：completed，报告带结论，没有原因字段', async () => {
    const root = await makeRoot();
    const fake = controllable();
    const harness = makeRegistry(openStore(root), fake.launch);
    await harness.registry.start(spec('s1'));

    fake.of('s1').settle({ ok: true, summary: '结论：三处调用点', locator: 'blob:1' });
    await waitFor(() => harness.reports.length === 1);

    expect(harness.reports[0]?.status).toBe('completed');
    expect(harness.reports[0]?.summary).toBe('结论：三处调用点');
    expect(harness.reports[0]?.locator).toBe('blob:1');
    expect(harness.reports[0]?.reason).toBeUndefined();
    expect(harness.registry.list()).toEqual([]);
  });
});

// ── 6. 重启后的孤儿 ───────────────────────────────────────────────────────

/**
 * **本节测的是别人家的回收路，而这正是重点。**
 *
 * 本包此前自带一份 `reapOrphans`：判据（在飞 + 持有者不是本实例）与 `plugin-work` 的
 * `orphanWorkOf` 逐字同形，而它**全仓零生产调用者**——`subagentAgentExtension` 从不调它。
 * `orphanWorkOf` 的判据由「只认 `assignee.kind === 'job'`」放宽成 `isDispatchableAssignee`
 * 之后，子代理项（`extension` 信封 + 建项时就盖的 `lifecycleId`）自己就落进了通用那条路，
 * 于是那份自带的判定从"唯一还在工作的一份"变成"迟早分叉的第二份"，已删。
 *
 * 因此这几条用例**必须走 `reclaimOrphanWork`**（`plugin-work` 的公开面），不走本包任何
 * 方法：删掉的那件事仍然有人做着，证据就是这里——通用回收路对本包建出来的记录生效。
 * 判定那一侧若被改回只认后台作业，这一节立刻变红。
 */
describe('孤儿', () => {
  it('持有者不是当前实例的在飞记录，被通用回收路收走并留痕', async () => {
    const root = await makeRoot();
    const dead = makeRegistry(openStore(root), controllable().launch, {
      lifecycleId: 'life-1',
      maxDepth: 2,
    });
    await dead.registry.start(spec('s1'));
    await dead.registry.start(spec('s1a', { parentId: 's1' }));

    // 进程重启：新的生命周期标识。
    const alive = makeRegistry(openStore(root), controllable().launch, { lifecycleId: 'life-2' });
    expect((await alive.registry.orphans()).map((record) => record.id)).toEqual(['s1', 's1a']);

    const outcome = await reclaimOrphanWork({ store: openStore(root), lifecycleId: 'life-2' });
    expect(outcome.reclaimed.map((entry) => entry.workId)).toEqual(['s1', 's1a']);
    expect(outcome.failures).toEqual([]);

    // 留痕：第三个实例重新读盘，看得到终态与原因——悄悄清掉等于抹掉事故现场。
    const later = makeRegistry(openStore(root), controllable().launch, { lifecycleId: 'life-3' });
    const listed = await later.registry.descendants();
    // 两个都收尾了，**没有一个还在飞**——这才是回收要保证的事。
    expect(listed.map((record) => record.status).every((status) => status !== 'running')).toBe(
      true,
    );
    // 祖先记 `failed`（回收方亲手写的）；**后代记 `interrupted`**，因为终态不变量
    // 已经把它级联成 `cancelled` 了——`cancelled` 是树的词汇表里「放弃的决定」，
    // 而账本把它投影成 `interrupted`。这里刻意不把后代硬掰回 `failed`：
    // 那要么让回收去重写一个已经了结的项（撞「终态先 reopen」），要么让账本去解析
    // 收尾原因的中文来猜它是怎么没的。两条都比"词不够精确"糟。
    expect(listed[0]?.status).toBe('failed');
    expect(listed[0]?.reason).toContain('life-1');
    // 机器可读的那个标识：留痕出自通用那条路，不是本包自己写的一句中文。
    expect(listed[0]?.reason).toContain(ORPHAN_RECLAIM_MARKER);
    expect(listed[1]?.status).toBe('interrupted');
    expect(await later.registry.orphans()).toEqual([]);
  });

  it('没记持有者的记录不算孤儿——判不出来就别判', async () => {
    const root = await makeRoot();
    const store = openStore(root);
    await seed(store, {
      id: 'ghost',
      status: 'in_progress',
      assignee: subagentAssignee('researcher'),
    });
    const harness = makeRegistry(store, controllable().launch, { lifecycleId: 'life-9' });

    expect(await harness.registry.orphans()).toEqual([]);
    const outcome = await reclaimOrphanWork({ store, lifecycleId: 'life-9' });
    expect(outcome.reclaimed).toEqual([]);
    expect((await harness.registry.descendants())[0]?.status).toBe('running');
  });

  it('自己实例在飞的子代理不是孤儿，通用回收路碰都不碰它', async () => {
    const root = await makeRoot();
    const fake = controllable();
    const store = openStore(root);
    const harness = makeRegistry(store, fake.launch, { lifecycleId: 'life-1' });
    await harness.registry.start(spec('s1'));

    expect(await harness.registry.orphans()).toEqual([]);
    const outcome = await reclaimOrphanWork({ store, lifecycleId: 'life-1' });
    expect(outcome.reclaimed).toEqual([]);
    expect(fake.of('s1').aborts).toEqual([]);
    expect((await harness.registry.descendants())[0]?.status).toBe('running');
  });
});

// ── 7. 老记录读得出来 ─────────────────────────────────────────────────────

/**
 * **工作项是持久数据**，盘上已经有一批 `params: { expert, mode }` 的子代理记录——
 * `mode` 是已经撤销掉的那个形态（一次性 / 可续）。撤销它的时候，账本这一侧只准
 * **不再写**，不准变得**读不出来**。
 *
 * 这一节此前是「一次性与可续在账本上分得开」，那三条走的全是 `registry.ask`——
 * 而那条路在产线上从来没通过（启动器不给 `ask`），三条绿灯靠的是一个自带 `ask`
 * 的替身。形态删了，判据换成真正还要守的这一条。
 */
describe('历史记录里的形态键', () => {
  it('一条带 mode 的老记录仍被认成子代理：进得了枚举，也算得上深度', async () => {
    const root = await makeRoot();
    const store = openStore(root);
    await seed(store, {
      id: 'old-1',
      status: 'in_progress',
      // **手拼**，不走 `subagentAssignee`：那个函数今天已经不写 `mode` 了，
      // 用它造样本等于把这条用例测成一句同义反复。
      assignee: {
        kind: 'extension',
        extKind: SUBAGENT_ASSIGNEE_KIND,
        params: { expert: 'researcher', mode: 'continuable' },
      },
    });
    const harness = makeRegistry(store, controllable().launch);

    const listed = await harness.registry.descendants();

    expect(listed.map((record) => record.id)).toEqual(['old-1']);
    expect(listed[0]?.expert).toBe('researcher');
    expect(listed[0]?.status).toBe('running');
    // 认得出才算得上深度：认不出来的话它在链上是透明的，后代的深度会少一层。
    expect(await harness.registry.depthOf('old-1')).toBe(1);
  });

  it('对照：`expert` 不是字符串的记录仍旧认不出来——放宽的只是"多出来的键"', async () => {
    const root = await makeRoot();
    const store = openStore(root);
    await seed(store, {
      id: 'broken-1',
      status: 'in_progress',
      assignee: {
        kind: 'extension',
        extKind: SUBAGENT_ASSIGNEE_KIND,
        params: { expert: 42, mode: 'one-shot' },
      },
    });
    const harness = makeRegistry(store, controllable().launch);

    expect(await harness.registry.descendants()).toEqual([]);
  });
});

// ── 树的不变量不许被绕过 ──────────────────────────────────────────────────

describe('账本长在工作项树上', () => {
  it('根层串行：第二个根级子代理被树拦下，理由可读且没有半条记录落盘', async () => {
    const root = await makeRoot();
    const harness = makeRegistry(openStore(root), controllable().launch);
    await harness.registry.start(spec('s1'));

    const message = await messageOf(harness.registry.start(spec('s2')));

    expect(message).toContain('parallelChildren');
    const listed = await harness.registry.descendants();
    expect(listed.map((record) => record.id)).toEqual(['s1']);
  });

  it('父项标记可并行后，同层两个子代理都起得来', async () => {
    const root = await makeRoot();
    const store = openStore(root);
    await seed(store, { id: 'fanout', parallelChildren: true });
    const harness = makeRegistry(store, controllable().launch);

    await harness.registry.start(spec('s1', { parentId: 'fanout' }));
    await harness.registry.start(spec('s2', { parentId: 'fanout' }));

    expect(harness.registry.list().map((running) => running.id)).toEqual(['s1', 's2']);
  });
});
