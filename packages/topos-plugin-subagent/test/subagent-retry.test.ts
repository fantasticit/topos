/**
 * 子代理**重发**：失败之后再派一次，账本上不许留下一堆并排的 failed。
 *
 * 实测的形态是「工作项堆积」：一个子代理失败，模型换个说法再派一个，于是树上
 * 同时躺着 failed 与 running 两条；再失败再派，就是三条。界面判「这份清单还在跑」
 * 与「这次任务办砸了」都靠状态，而三条并排的记录把这两个问题一起弄糊了。
 *
 * 提示词层面本来可以写一句「重发成功后把原项改成 cancelled」，但那是**状态流转与
 * 计数**——模型忘了就没了，而且事后分不清是它没遵守还是机制坏了。因此这里把两件事
 * 落到工具面：
 *
 *  1. **`retry_of` 显式指认**它重发的是哪一条，工具据此把原项改成 `cancelled`
 *     并写清「已由谁重发」——`failed` 不再留着；
 *  2. **重发链最多两环**：同一件事第三次重发直接被拒，理由里明说该去找用户。
 *     链靠 `WorkItem.retryOf` 这个**结构化字段**串起来，不靠解析 `terminalReason`
 *     那句中文——那句话改一次措辞，计数就永久失效且不会有东西报错。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import type { ResolvedExpert } from '@core/expert/types';
import type { InputResponder } from '@core/security/types';
import {
  SUBAGENT_CONTAINER_ID,
  SUBAGENT_DISPATCH_CHOICES,
  closeSubagentContainer,
  createSubagentTools,
} from '@/tools';
import type { Tool, ToolContext } from '@core/tools/types';
import { createSubagentRegistry, type SubagentLaunch } from '@/registry';
import { applyWorkOperation } from '@topos/plugin-work';
import { createWorkStore } from '@topos/plugin-work';
import type { WorkId, WorkItem, WorkStore } from '@topos/plugin-work';
import { subagentAssignee } from '@/types';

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
const CTX = {} as ToolContext;

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

interface Harness {
  readonly start: Tool;
  readonly work: WorkStore;
  /** 让当前在飞的子代理全部以失败收尾。**真收尾**，不是把记录改一下。 */
  readonly failAll: () => Promise<void>;
}

/** 一个由测试控制何时、以什么结局收尾的子代理执行。 */
function controllable(): { launch: SubagentLaunch; fail: () => void } {
  let finish: ((outcome: { ok: false; reason: string }) => void) | undefined;
  const done = new Promise<{ ok: false; reason: string }>((resolve) => {
    finish = resolve;
  });
  return {
    launch: { done, abort: () => finish?.({ ok: false, reason: '被叫停' }) },
    fail: () => finish?.({ ok: false, reason: '专家没能完成' }),
  };
}

async function makeTools(
  options: {
    readonly ask?: InputResponder;
    readonly wrapWork?: (raw: WorkStore) => WorkStore;
  } = {},
): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-subagent-retry-'));
  roots.push(root);
  const store = createLocalEventStore({ root }) as EventStore<unknown>;
  const raw = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store },
    workspaceStore: store,
    applyOperation: applyWorkOperation,
  });
  const work = options.wrapWork?.(raw) ?? raw;
  let seq = 0;
  const live: { fail: () => void }[] = [];
  const registry = createSubagentRegistry({
    store: work,
    lifecycleId: 'life-1',
    launch: () => {
      const one = controllable();
      live.push(one);
      return one.launch;
    },
    onSettled: () => closeSubagentContainer(work),
  });
  const [start] = createSubagentTools({
    registry,
    work,
    newId: () => `sub-${(seq += 1)}`,
    experts: NO_EXPERTS,
    resolveExpert: ANY_EXPERT,
    ...(options.ask === undefined ? {} : { ask: options.ask }),
  });
  return {
    start: start as Tool,
    work,
    failAll: async () => {
      for (const one of live.splice(0)) {
        one.fail();
      }
      // 结局要真的写进账本才算失败——`registry.waitFor` 是那一步的唯一同步点。
      await registry.waitFor();
    },
  };
}

/** 子代理容器：`retry_of` 只认挂在它下面的记录。 */
const CONTAINER: WorkItem = {
  id: SUBAGENT_CONTAINER_ID,
  title: '子代理',
  status: 'pending',
  scope: 'session',
  assignee: { kind: 'self' },
  origin: { kind: 'model' },
  parallelChildren: true,
};

const itemOf = async (work: WorkStore, id: WorkId): Promise<WorkItem | undefined> =>
  (await work.load()).find((item) => item.id === id);

describe('subagent_start 的重发纪律', () => {
  it('重发成功后原项改成 cancelled，failed 不留在树上', async () => {
    const tools = await makeTools();
    await tools.start.execute({ expert: 'scout', task: '查一下 A' }, CTX);
    await tools.failAll();
    expect((await itemOf(tools.work, 'sub-1'))?.status).toBe('failed');

    const again = await tools.start.execute(
      { expert: 'scout', task: '查一下 A，这次只看 README', retry_of: 'sub-1' },
      CTX,
    );

    expect(again.ok).toBe(true);
    const original = await itemOf(tools.work, 'sub-1');
    expect(original?.status).toBe('cancelled');
    // 「已由谁重发」必须留痕：改成 cancelled 却不说是谁接手，等于把失败抹掉了。
    expect(original?.terminalReason).toContain('sub-2');
    // 链是结构化的，不靠解析那句中文。
    expect((await itemOf(tools.work, 'sub-2'))?.retryOf).toBe('sub-1');
  });

  it('第三次重发被拒，理由里指明该去找用户，且不会再建出一条工作项', async () => {
    const tools = await makeTools();
    await tools.start.execute({ expert: 'scout', task: 'A' }, CTX);
    await tools.failAll();
    await tools.start.execute({ expert: 'scout', task: 'A 第二版', retry_of: 'sub-1' }, CTX);
    await tools.failAll();
    const second = await tools.start.execute(
      { expert: 'scout', task: 'A 第三版', retry_of: 'sub-2' },
      CTX,
    );
    expect(second.ok).toBe(true);
    await tools.failAll();

    const third = await tools.start.execute(
      { expert: 'scout', task: 'A 第四版', retry_of: 'sub-3' },
      CTX,
    );

    expect(third.ok).toBe(false);
    expect(third.code).toBe('invalid-input');
    expect(await itemOf(tools.work, 'sub-4')).toBeUndefined();
  });

  it('指着一个还在飞的子代理重发会被拒——那不是重发，是重复派人', async () => {
    const tools = await makeTools();
    await tools.start.execute({ expert: 'scout', task: 'A' }, CTX);

    const result = await tools.start.execute(
      { expert: 'scout', task: 'A 再来', retry_of: 'sub-1' },
      CTX,
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
    // 出路只能是真有的那件工具；「中断」没有对应的工具，写了模型会去找。
    expect(result.output).toContain('subagent_wait');
    expect(result.output).not.toContain('中断');
  });

  it('指着一个不存在的标识重发会被拒，而不是当成没给悄悄放过', async () => {
    const tools = await makeTools();

    const result = await tools.start.execute(
      { expert: 'scout', task: 'A', retry_of: '不存在的项' },
      CTX,
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
    expect((await tools.work.load()).filter((item) => item.id !== SUBAGENT_CONTAINER_ID)).toEqual(
      [],
    );
  });

  it('不给 retry_of 的普通派发一个字都不受影响', async () => {
    const tools = await makeTools();

    const first = await tools.start.execute({ expert: 'scout', task: 'A' }, CTX);
    const second = await tools.start.execute({ expert: 'scout', task: 'B' }, CTX);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect((await itemOf(tools.work, 'sub-1'))?.retryOf).toBeUndefined();
  });

  it('两次重发都在等授权时，先落地的一次会让迟到同意的另一次停止启动', async () => {
    type Answer = Awaited<ReturnType<InputResponder>>;
    const approvals: Array<(response: Answer) => void> = [];
    let bothAsked: (() => void) | undefined;
    const askedTwice = new Promise<void>((resolve) => {
      bothAsked = resolve;
    });
    const tools = await makeTools({
      ask: async () =>
        new Promise<Answer>((resolve) => {
          approvals.push(resolve);
          if (approvals.length === 2) {
            bothAsked?.();
          }
        }),
    });
    await tools.work.apply([
      { kind: 'create', item: CONTAINER },
      {
        kind: 'create',
        item: {
          id: 'old-attempt',
          parentId: SUBAGENT_CONTAINER_ID,
          title: '旧尝试',
          status: 'failed',
          scope: 'session',
          assignee: subagentAssignee('scout'),
          origin: { kind: 'model' },
        },
      },
    ]);
    const retry = (task: string) =>
      tools.start.execute({ expert: 'scout', task, retry_of: 'old-attempt' }, CTX);
    const first = retry('第一次重发').then((result) => ({ call: 'first' as const, result }));
    const late = retry('迟到的第二次重发').then((result) => ({ call: 'late' as const, result }));
    await askedTwice;
    const approved: Answer = {
      outcome: 'answered',
      choiceId: SUBAGENT_DISPATCH_CHOICES.yes,
      value: '开始执行',
    };

    approvals[0]?.(approved);
    const landed = await Promise.race([first, late]);
    approvals[1]?.(approved);
    const delayed = await (landed.call === 'first' ? late : first);

    expect(landed.result.ok).toBe(true);
    expect(delayed.result.ok).toBe(false);
    expect((await tools.work.load()).filter((item) => item.retryOf === 'old-attempt')).toHaveLength(
      1,
    );
    await tools.failAll();
  });

  it('授权等待期间同身份原项已产生新 attempt 时，不重复启动', async () => {
    type Answer = Awaited<ReturnType<InputResponder>>;
    let approve: ((response: Answer) => void) | undefined;
    let asked: (() => void) | undefined;
    const reachedApproval = new Promise<void>((resolve) => {
      asked = resolve;
    });
    const tools = await makeTools({
      ask: async () =>
        new Promise<Answer>((resolve) => {
          approve = resolve;
          asked?.();
        }),
    });
    await tools.work.apply([
      { kind: 'create', item: CONTAINER },
      {
        kind: 'create',
        item: {
          id: 'old-attempt',
          parentId: SUBAGENT_CONTAINER_ID,
          title: '旧尝试',
          status: 'in_progress',
          scope: 'session',
          assignee: subagentAssignee('scout'),
          origin: { kind: 'model' },
          lifecycleId: 'life-1',
        },
      },
    ]);
    await tools.work.apply([{ kind: 'update', id: 'old-attempt', status: 'failed' }]);
    const retrying = tools.start.execute(
      { expert: 'scout', task: '重发', retry_of: 'old-attempt' },
      CTX,
    );
    await reachedApproval;
    await tools.work.apply([{ kind: 'reopen', id: 'old-attempt' }]);
    await tools.work.apply([
      {
        kind: 'update',
        id: 'old-attempt',
        status: 'in_progress',
        lifecycleId: 'life-1',
      },
    ]);
    await tools.work.apply([{ kind: 'update', id: 'old-attempt', status: 'failed' }]);
    approve?.({
      outcome: 'answered',
      choiceId: SUBAGENT_DISPATCH_CHOICES.yes,
      value: '开始执行',
    });

    const result = await retrying;
    expect(result.ok).toBe(false);
    expect((await tools.work.load()).filter((item) => item.retryOf === 'old-attempt')).toEqual([]);
  });

  it('重发收尾写入前原 attempt 已改派时，不覆盖新的完整指派', async () => {
    const reassigned = subagentAssignee('reviewer');
    let raced = false;
    const tools = await makeTools({
      wrapWork: (raw) => ({
        load: () => raw.load(),
        apply: async (operations) => {
          if (!raced && operations.some((operation) => operation.kind === 'reopen')) {
            raced = true;
            await raw.apply([{ kind: 'update', id: 'old-attempt', assignee: reassigned }]);
          }
          return raw.apply(operations);
        },
      }),
    });
    await tools.work.apply([
      { kind: 'create', item: CONTAINER },
      {
        kind: 'create',
        item: {
          id: 'old-attempt',
          parentId: SUBAGENT_CONTAINER_ID,
          title: '旧尝试',
          status: 'failed',
          scope: 'session',
          assignee: subagentAssignee('scout'),
          origin: { kind: 'model' },
        },
      },
    ]);

    const result = await tools.start.execute(
      { expert: 'scout', task: '重发但不覆盖改派', retry_of: 'old-attempt' },
      CTX,
    );

    expect(result.ok).toBe(true);
    expect(await itemOf(tools.work, 'old-attempt')).toMatchObject({
      status: 'failed',
      assignee: reassigned,
    });
    await tools.failAll();
  });
});

describe('retry_of 只重发 subagent_start 派出的记录', () => {
  it('指向流程里的专家步骤时被拒，树一条不变，同层后继照常推进', async () => {
    const tools = await makeTools();
    const step: WorkItem = {
      id: 'step-1',
      title: '审一遍结算模块',
      status: 'failed',
      terminalReason: '专家没能完成',
      scope: 'session',
      assignee: subagentAssignee('scout'),
      origin: { kind: 'workflow', ref: 'review' },
    };
    const next: WorkItem = {
      id: 'step-2',
      title: '收尾',
      status: 'pending',
      scope: 'session',
      assignee: { kind: 'self' },
      origin: { kind: 'workflow', ref: 'review' },
    };
    await tools.work.apply([
      { kind: 'create', item: { ...step, status: 'pending' } },
      { kind: 'create', item: next },
      { kind: 'update', id: 'step-1', status: 'failed', terminalReason: '专家没能完成' },
    ]);
    const before = await tools.work.load();

    const result = await tools.start.execute(
      { expert: 'scout', task: '再审一遍', retry_of: 'step-1' },
      CTX,
    );

    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/work_update/u);
    expect(result.output).toMatch(/reopen=true/u);
    expect(await tools.work.load()).toEqual(before);
    const moved = await tools.work.apply([{ kind: 'update', id: 'step-2', status: 'in_progress' }]);
    expect(moved.ok).toBe(true);
  });
});
