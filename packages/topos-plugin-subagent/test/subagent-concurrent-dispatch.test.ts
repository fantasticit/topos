/**
 * 一次分工派 4 个人，**4 个都得派得出去**。
 *
 * 实测撞到的原话：「团队分工时，4 个并发只有 1 个成功，其余 3 个由于容器冲突被拒绝」。
 *
 * 不是并发闸门在拦——容器项本来就标着 `parallelChildren`，同层名额那一关它过得去。
 * 真正的原因在 `ensureContainer` 自己：它「先 `load` 看在不在，再 `apply` 建/重开」，
 * 而这两步之间没有原子性。同一条模型响应里的多个 `subagent_start` 走各自的车道并发跑
 * （`loop/pipeline.ts` 的 `planLanes`：非写类工具一个调用一条道），于是 4 个人同时
 * 读到"容器不在"，接着 4 个人同时去建**同一个固定标识**的容器——`WorkStore.apply`
 * 把写串行化了，第一个建成，剩下 3 个撞 `duplicate-id`。用户猜的"同名"猜对了一半：
 * 撞的不是子代理的标识（那是一人一个），是容器的。
 *
 * 容器已经收尾过的那一批走的是另一条路（`reopen`），撞法一模一样：第一个重开成功，
 * 剩下的看到的已经不是终态了，撞 `illegal-transition`。**两条路都要测**——只测一条，
 * 修的时候很容易只补一条。
 *
 * 断言落在**结局**上（几个派出去了、树上挂了几条），不落在拒绝理由的文案上。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import type { ResolvedExpert } from '@core/expert/types';
import { SUBAGENT_CONTAINER_ID, closeSubagentContainer, createSubagentTools } from '@/tools';
import type { Tool, ToolContext } from '@core/tools/types';
import { createSubagentRegistry, type SubagentLaunch } from '@/registry';
import { applyWorkOperation } from '@topos/plugin-work';
import { createWorkStore } from '@topos/plugin-work';
import { isTerminalStatus } from '@topos/plugin-work';
import type { WorkApplyResult, WorkItem, WorkOperation, WorkStore } from '@topos/plugin-work';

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

/** 一个不自己结束的执行——除非被掐。"同时在飞"因此是真的同时。 */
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
  readonly work: WorkStore;
  /** 让在飞的全部收尾，并等到容器真的进了终态。 */
  readonly settleAll: () => Promise<void>;
}

async function makeTools(): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-subagent-concurrent-'));
  roots.push(root);
  const store = createLocalEventStore({ root }) as EventStore<unknown>;
  const work = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store },
    workspaceStore: store,
    applyOperation: applyWorkOperation,
  });
  let seq = 0;
  const stoppers: Array<() => void> = [];
  const registry = createSubagentRegistry({
    store: work,
    lifecycleId: 'life-1',
    launch: () => {
      const launch = pendingLaunch();
      stoppers.push(() => launch.abort());
      return launch;
    },
    onSettled: () => closeSubagentContainer(work),
  });
  const [start] = createSubagentTools({
    registry,
    work,
    newId: () => `sub-${(seq += 1)}`,
    experts: NO_EXPERTS,
    resolveExpert: ANY_EXPERT,
  });
  return {
    start: start as Tool,
    work,
    settleAll: async (): Promise<void> => {
      stoppers.splice(0).forEach((stop) => stop());
      // **条件轮询，不是睡一觉**：收尾是异步的，等的是"容器已进终态"这个条件本身。
      // 固定墙钟等于把一个竞态换成另一个竞态。
      for (;;) {
        const container = (await work.load()).find((item) => item.id === SUBAGENT_CONTAINER_ID);
        if (container !== undefined && isTerminalStatus(container.status)) {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    },
  };
}

/** 同一拍并发派 `count` 个。返回各自的成败。 */
async function dispatch(start: Tool, count: number): Promise<readonly boolean[]> {
  const results = await Promise.all(
    Array.from({ length: count }, (_unused, index) =>
      start.execute({ expert: 'scout', task: `第 ${String(index + 1)} 件事` }, CTX),
    ),
  );
  return results.map((result) => result.ok);
}

function memoryStore(initial: readonly WorkItem[]): WorkStore {
  let items = [...initial];
  return {
    load: async () => items,
    apply: async (operations: readonly WorkOperation[]): Promise<WorkApplyResult> => {
      let next = items;
      const changed = new Set<string>();
      const cascaded = new Set<string>();
      for (const operation of operations) {
        const result = applyWorkOperation(next, operation);
        if (!result.ok) {
          return result;
        }
        next = [...result.items];
        result.changed.forEach((id) => changed.add(id));
        result.cascaded?.forEach((id) => cascaded.add(id));
      }
      items = next;
      return cascaded.size === 0
        ? { ok: true, items, changed: [...changed] }
        : { ok: true, items, changed: [...changed], cascaded: [...cascaded] };
    },
  };
}

describe('一次并发派多个子代理', () => {
  it('容器还没建过时，4 个并发全部派得出去', async () => {
    const tools = await makeTools();

    const ok = await dispatch(tools.start, 4);

    expect(ok).toEqual([true, true, true, true]);
  });

  it('4 个人都真的挂在容器下面，容器仍然只有一条', async () => {
    const tools = await makeTools();

    await dispatch(tools.start, 4);

    const items = await tools.work.load();
    expect(items.filter((item) => item.id === SUBAGENT_CONTAINER_ID)).toHaveLength(1);
    expect(items.filter((item) => item.parentId === SUBAGENT_CONTAINER_ID)).toHaveLength(4);
  });

  it('上一批收尾把容器关掉之后，下一批 4 个并发照样全部派得出去', async () => {
    const tools = await makeTools();
    await dispatch(tools.start, 1);
    await tools.settleAll();

    const ok = await dispatch(tools.start, 4);

    expect(ok).toEqual([true, true, true, true]);
  });

  it('重开这一路上也只留一条容器，第二批照样挂得上去', async () => {
    const tools = await makeTools();
    await dispatch(tools.start, 1);
    await tools.settleAll();

    await dispatch(tools.start, 4);

    const items = await tools.work.load();
    expect(items.filter((item) => item.id === SUBAGENT_CONTAINER_ID)).toHaveLength(1);
    expect(items.filter((item) => item.parentId === SUBAGENT_CONTAINER_ID)).toHaveLength(5);
  });

  it('新建子代理已经确认容器开放时，并发关闭不会让启动撞上终态父项', async () => {
    const raw = memoryStore([
      {
        id: SUBAGENT_CONTAINER_ID,
        title: '子代理',
        status: 'pending',
        scope: 'session',
        assignee: { kind: 'self' },
        origin: { kind: 'model' },
        parallelChildren: true,
      },
    ]);
    let releaseChild: (() => void) | undefined;
    let childReachedWrite: (() => void) | undefined;
    const childAtWrite = new Promise<void>((resolve) => {
      childReachedWrite = resolve;
    });
    const childGate = new Promise<void>((resolve) => {
      releaseChild = resolve;
    });
    const work: WorkStore = {
      load: () => raw.load(),
      apply: async (operations) => {
        if (
          operations.some(
            (operation) => operation.kind === 'create' && operation.item.id === 'sub-race',
          )
        ) {
          childReachedWrite?.();
          await childGate;
        }
        return raw.apply(operations);
      },
    };
    const registry = createSubagentRegistry({
      store: work,
      lifecycleId: 'life-race',
      launch: () => pendingLaunch(),
    });
    const [start] = createSubagentTools({
      registry,
      work,
      newId: () => 'sub-race',
      experts: NO_EXPERTS,
      resolveExpert: ANY_EXPERT,
    });

    const starting = (start as Tool).execute({ expert: 'scout', task: '并发新任务' }, CTX);
    await childAtWrite;
    const closing = closeSubagentContainer(work);
    await new Promise<void>((resolve) => setImmediate(resolve));
    releaseChild?.();
    const [, started] = await Promise.all([closing, starting]);

    const items = await work.load();
    expect(started.ok).toBe(true);
    expect(items.find((item) => item.id === 'sub-race')?.status).toBe('in_progress');
    expect(items.find((item) => item.id === SUBAGENT_CONTAINER_ID)?.status).toBe('pending');
  });

  it('关闭写入进入临界区前父项已改派时，不覆盖新的完整指派', async () => {
    const raw = memoryStore([
      {
        id: SUBAGENT_CONTAINER_ID,
        title: '子代理',
        status: 'pending',
        scope: 'session',
        assignee: { kind: 'self' },
        origin: { kind: 'model' },
        parallelChildren: true,
      },
    ]);
    const reassigned: WorkItem['assignee'] = { kind: 'user' };
    let raced = false;
    const work: WorkStore = {
      load: () => raw.load(),
      apply: async (operations) => {
        if (!raced) {
          raced = true;
          await raw.apply([{ kind: 'update', id: SUBAGENT_CONTAINER_ID, assignee: reassigned }]);
        }
        return raw.apply(operations);
      },
    };

    await closeSubagentContainer(work);

    expect((await work.load()).find((item) => item.id === SUBAGENT_CONTAINER_ID)).toMatchObject({
      status: 'pending',
      assignee: reassigned,
    });
  });

  it('关闭扫描后同身份父项已重开时，不覆盖新的 attempt', async () => {
    const raw = memoryStore([
      {
        id: SUBAGENT_CONTAINER_ID,
        title: '子代理',
        status: 'in_progress',
        scope: 'session',
        assignee: { kind: 'self' },
        origin: { kind: 'model' },
        lifecycleId: 'life-1',
        attempt: 1,
        parallelChildren: true,
      },
    ]);
    let raced = false;
    const work: WorkStore = {
      load: () => raw.load(),
      apply: async (operations) => {
        if (!raced) {
          raced = true;
          await raw.apply([{ kind: 'update', id: SUBAGENT_CONTAINER_ID, status: 'failed' }]);
          await raw.apply([{ kind: 'reopen', id: SUBAGENT_CONTAINER_ID }]);
          await raw.apply([
            {
              kind: 'update',
              id: SUBAGENT_CONTAINER_ID,
              status: 'in_progress',
              lifecycleId: 'life-1',
            },
          ]);
        }
        return raw.apply(operations);
      },
    };

    await closeSubagentContainer(work);

    expect((await work.load()).find((item) => item.id === SUBAGENT_CONTAINER_ID)).toMatchObject({
      status: 'in_progress',
      attempt: 2,
    });
  });
});

/*
 * 复查后置条件**不等于把失败一律咽掉**。
 *
 * 这一条守的是那道边界：写被拒、而复查发现容器**确实**还是终态时，理由必须原样抬出去。
 * 咽掉的话，接着 `registry.start` 会拿一个终态父项去挂，抛出来的是「父项已终结」一类
 * 与真实原因无关的话——正是 `ensureContainer` 那句「返回值必须看」当初要挡的事故形态。
 *
 * 变异检验逼出来的：只有前面四条时，把 `containerReady` 里的终态判断删掉，全仓一条都不红。
 * 原因是那四条里"写失败"永远伴随着"别人已经把容器开好了"，终态那一支根本走不到。
 * **断言得挪到有区分力的这一层，而不是把它放宽。**
 *
 * 用替身而不是真存储：真存储上「apply 一直失败、容器一直终态」造不出来——`reopen` 会成功。
 */
describe('容器确实开不了时', () => {
  const REFUSED = '树这一侧给的那句真理由';

  function refusingStore(status: 'done' | 'pending'): WorkStore {
    const container: WorkItem = {
      id: SUBAGENT_CONTAINER_ID,
      title: '子代理',
      status,
      scope: 'session',
      assignee: { kind: 'self' },
      origin: { kind: 'model' },
      parallelChildren: true,
    };
    return {
      load: async (): Promise<readonly WorkItem[]> => [container],
      apply: async () => ({ ok: false, code: 'illegal-transition', message: REFUSED }),
    };
  }

  function startWith(work: WorkStore): Tool {
    const registry = createSubagentRegistry({
      store: work,
      lifecycleId: 'life-2',
      launch: () => pendingLaunch(),
    });
    const [start] = createSubagentTools({
      registry,
      work,
      newId: () => 'sub-x',
      experts: NO_EXPERTS,
      resolveExpert: ANY_EXPERT,
    });
    return start as Tool;
  }

  it('容器仍是终态，就把树给的理由原样交出去，不当成"别人替我开好了"', async () => {
    const start = startWith(refusingStore('done'));

    const result = await start.execute({ expert: 'scout', task: 'A' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain(REFUSED);
  });

  it('容器已经被别人开着，写失败就不算失败', async () => {
    const start = startWith(refusingStore('pending'));

    // 这一步的收场是"被建子代理那一关拦下"而不是"被容器那一关拦下"，两种收场的形状
    // 不同（一个抛、一个回一条失败），所以两边都收进来再看内容——测的是**卡在了哪一关**。
    const outcome = await start.execute({ expert: 'scout', task: 'A' }, CTX).then(
      (result) => result.output,
      (error: unknown) => String(error),
    );

    expect(outcome).not.toContain('建不出子代理容器项');
  });
});
