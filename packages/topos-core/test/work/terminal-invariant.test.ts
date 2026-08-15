/**
 * tasks（P5）9.1–9.4、9.8、9.11：**终态项不得有非终态后代**。
 *
 * 这条不变量的形状是 2026-08-14 裁决的：不是一条「父项进终态时顺手做点什么」的级联规则，
 * 而是一条**不变量**，因此三个入口同守（父项进终态 / 终态项下建子项 / 重开终态父项的子项）。
 * 按终态分岔而不是三选一：
 *
 *  - `done` 是一个**可证伪的声称**——子项没了结，这句话就是假的 → 拒绝；
 *  - `cancelled` / `failed` 是一个**放弃的决定**——放弃无条件生效 → 级联收尾。
 *
 * 断言纪律与既有两个文件一致：钉拒绝码，不钉措辞；需要标识时断言标识**经结构化细节**
 * 给出（`details.openChildren`），而不是断言 message 里恰好出现了那几个字。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createLocalEventStore } from '@/store/local/event-store';
import type { EventStore } from '@/store/types';
import { createWorkStore } from '@/work/store';
import { applyWorkOperation, applyWorkOperations } from '@/work/tree';
import {
  WorkError,
  type BlockReason,
  type WorkApplyResult,
  type WorkItem,
  type WorkOperation,
} from '@/work/types';

// ── 夹具 ──────────────────────────────────────────────────────────────────

function item(id: string, over: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: `任务 ${id}`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    ...over,
  };
}

const askUser: BlockReason = { kind: 'awaiting-user', requestId: 'req-1' };

function expectOk(result: WorkApplyResult): Extract<WorkApplyResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(`期望通过，实际被拒：${result.code} ${result.message}`);
  }
  return result;
}

function expectReject(
  result: WorkApplyResult,
  code: string,
): Extract<WorkApplyResult, { ok: false }> {
  if (result.ok) {
    throw new Error(`期望被拒（${code}），实际通过`);
  }
  expect(result.code).toBe(code);
  return result;
}

function find(result: WorkApplyResult, id: string): WorkItem {
  const found = expectOk(result).items.find((entry) => entry.id === id);
  if (found === undefined) {
    throw new Error(`结果集里没有 ${id}`);
  }
  return found;
}

function finish(id: string, status: WorkItem['status']): WorkOperation {
  return { kind: 'update', id, status };
}

// ── 9.1 取消 / 失败 → 整棵子树级联收尾 ────────────────────────────────────

describe('放弃的决定：cancelled / failed 级联收尾整棵同域子树', () => {
  /** 三层：root → mid → leaf，外加一个受阻的与一个已终结的。 */
  const tree = (): WorkItem[] => [
    item('root'),
    item('mid', { parentId: 'root', status: 'in_progress' }),
    item('leaf', { parentId: 'mid' }),
    item('blockedLeaf', { parentId: 'mid', status: 'blocked', blockReason: askUser }),
    item('alreadyDone', { parentId: 'root', status: 'done' }),
  ];

  for (const status of ['cancelled', 'failed'] as const) {
    it(`父项置 ${status} 时，同域非终态后代整棵子树变 cancelled`, () => {
      const result = applyWorkOperation(tree(), finish('root', status));

      expect(find(result, 'root').status).toBe(status);
      // 后代一律 `cancelled`，不是跟着父项变 `failed`：失败的是父项，子项是被放弃的。
      for (const id of ['mid', 'leaf', 'blockedLeaf']) {
        expect(find(result, id).status).toBe('cancelled');
      }
      // 已经终结的后代不被改写——它有自己的结局，级联不该顶掉它。
      expect(find(result, 'alreadyDone').status).toBe('done');
    });
  }

  it('被级联收尾的项各自带着级联来源，看得出是被谁收的', () => {
    const result = applyWorkOperation(tree(), finish('root', 'cancelled'));

    for (const id of ['mid', 'leaf', 'blockedLeaf']) {
      const reason = find(result, id).terminalReason;
      expect(reason).toBeDefined();
      // 没有来源就只剩一句"被取消了"，没人答得出是谁取消的、为什么。
      expect(reason).toContain('root');
    }
  });

  it('级联的那几项经结构化字段给出，不必去解析中文', () => {
    // 接线者要据它把对应的后台作业 `abort()` 掉；靠解析 terminalReason 里那句话
    // 去中止进程，等于把一条会烧 CPU 的路径押在措辞上。
    const result = expectOk(applyWorkOperation(tree(), finish('root', 'cancelled')));

    expect([...(result.cascaded ?? [])].sort()).toEqual(['blockedLeaf', 'leaf', 'mid']);
    // 级联的项同时出现在 changed 里：下游同步靠它，两份列表不能各说各话。
    for (const id of result.cascaded ?? []) {
      expect(result.changed).toContain(id);
    }
  });

  it('受阻后代的受阻原因一并被清掉——留着就是一条过期的谎话', () => {
    // 第 4 条纪律（离开受阻时清原因）在这条新路径上同样适用：留着的话，
    // 用户稍后应答，自动恢复会据它把一个已被取消的项"恢复"回待办。
    const result = applyWorkOperation(tree(), finish('root', 'cancelled'));

    expect(find(result, 'blockedLeaf').blockReason).toBeUndefined();
  });

  it('没有后代时不谎报级联', () => {
    const result = expectOk(applyWorkOperation([item('solo')], finish('solo', 'cancelled')));

    expect(result.cascaded ?? []).toEqual([]);
    expect(result.changed).toEqual(['solo']);
  });

  it('级联穿过已终结的中间项，够到它下面还活着的后代', () => {
    // 历史数据里可能存在（本不变量之前落盘的）"已终结的父 + 活着的子"。
    // 剪在已终结的中间项上，等于把这批活项永久留在树上。
    const items = [
      item('root'),
      item('deadMid', { parentId: 'root', status: 'done' }),
      item('aliveLeaf', { parentId: 'deadMid', status: 'in_progress' }),
    ];

    expect(find(applyWorkOperation(items, finish('root', 'cancelled')), 'aliveLeaf').status).toBe(
      'cancelled',
    );
  });

  it('不碰子树以外的项', () => {
    const items = [
      item('root'),
      item('child', { parentId: 'root' }),
      item('outsider'),
      item('outsiderChild', { parentId: 'outsider', status: 'in_progress' }),
    ];

    const result = applyWorkOperation(items, finish('root', 'cancelled'));

    expect(find(result, 'outsider').status).toBe('pending');
    expect(find(result, 'outsiderChild').status).toBe('in_progress');
  });

  it('入参集合带环时级联不死循环', () => {
    // 环由 `create` / 折叠那侧拦，但读盘读到一份坏数据时这里不能挂死。
    const items = [
      item('a', { parentId: 'b' }),
      item('b', { parentId: 'a' }),
      item('root'),
      item('c', { parentId: 'root' }),
    ];

    expect(find(applyWorkOperation(items, finish('root', 'cancelled')), 'c').status).toBe(
      'cancelled',
    );
  });
});

// ── 9.2 done 被未了结的后代拒绝 ───────────────────────────────────────────

describe('可证伪的声称：done 被未了结的同域后代拒绝', () => {
  const tree = (): WorkItem[] => [
    item('root'),
    item('open', { parentId: 'root' }),
    item('closed', { parentId: 'root', status: 'done' }),
  ];

  it('有未了结的同域子项时，父项置 done 被拒', () => {
    expectReject(applyWorkOperation(tree(), finish('root', 'done')), 'open-children');
  });

  it('未了结的那些标识经结构化细节给出，不是只写进 message', () => {
    // 与 `layer-busy` 要说清是谁占着位同一条理由：只写进中文，调用方就只能解析那句话。
    const rejected = expectReject(
      applyWorkOperation(tree(), finish('root', 'done')),
      'open-children',
    );

    expect(rejected.details?.openChildren).toEqual(['open']);
  });

  it('深埋的未了结后代同样挡住——不变量说的是后代，不是子项', () => {
    const items = [
      item('root'),
      item('mid', { parentId: 'root', status: 'done' }),
      item('deep', { parentId: 'mid', status: 'blocked', blockReason: askUser }),
    ];

    const rejected = expectReject(
      applyWorkOperation(items, finish('root', 'done')),
      'open-children',
    );
    expect(rejected.details?.openChildren).toEqual(['deep']);
  });

  it('后代全部了结之后放行，且不谎报级联', () => {
    const items = [
      item('root'),
      item('a', { parentId: 'root', status: 'done' }),
      item('b', { parentId: 'root', status: 'cancelled' }),
      item('c', { parentId: 'root', status: 'failed' }),
    ];

    const result = expectOk(applyWorkOperation(items, finish('root', 'done')));

    expect(find(result, 'root').status).toBe('done');
    expect(result.cascaded ?? []).toEqual([]);
  });

  it('叶子项照常勾完成', () => {
    expect(find(applyWorkOperation([item('leaf')], finish('leaf', 'done')), 'leaf').status).toBe(
      'done',
    );
  });

  it('修订一个已经终结的项不重新过闸门——那不是一次"进入终态"', () => {
    // `op.status` 缺省时算出来的 status 等于当前状态，于是一次改 detail 的更新在实现里
    // 长得和一次收尾一模一样。不区分的话，给一个 legacy 的 done 项（它下面还挂着活后代）
    // 改个标题都会被拒，而拒绝这次更新救不回任何东西。
    const legacy = [item('root', { status: 'done' }), item('open', { parentId: 'root' })];

    const result = applyWorkOperation(legacy, { kind: 'update', id: 'root', detail: '复盘' });

    expect(find(result, 'root').detail).toBe('复盘');
    expect(find(result, 'open').status).toBe('pending');
  });

  it('必经那道闸门同样不追认：修订已终结的项不看同层必经前驱', () => {
    const legacy = [
      item('p'),
      item('gate', { parentId: 'p', required: true }),
      item('after', { parentId: 'p', status: 'done' }),
    ];

    expect(
      find(applyWorkOperation(legacy, { kind: 'update', id: 'after', detail: 'x' }), 'after')
        .detail,
    ).toBe('x');
  });

  it('拒绝时一个字都没落地：树原样不动', () => {
    const input = tree();
    const before = structuredClone(input);

    applyWorkOperation(input, finish('root', 'done'));

    expect(input).toEqual(before);
  });
});

// ── 9.3 另外两个入口 ──────────────────────────────────────────────────────

describe('终态项之下不得创建子项', () => {
  for (const status of ['done', 'failed', 'cancelled'] as const) {
    it(`父项处于 ${status} 时建子项被拒（parent-terminal，不是 parent-missing）`, () => {
      const items = [item('p', { status })];

      const rejected = expectReject(
        applyWorkOperation(items, { kind: 'create', item: item('c', { parentId: 'p' }) }),
        'parent-terminal',
      );
      // 出路是「先重开父项」，与「父项不存在→去建一个」正好相反，因此不能合成一个码。
      expect(rejected.details?.conflictingId).toBe('p');
    });
  }

  it('父项不是终态时照常建', () => {
    const items = [item('p', { status: 'in_progress' })];

    expect(
      find(applyWorkOperation(items, { kind: 'create', item: item('c', { parentId: 'p' }) }), 'c')
        .status,
    ).toBe('pending');
  });

  it('重开父项之后就能建了', () => {
    const reopened = expectOk(
      applyWorkOperation([item('p', { status: 'done' })], { kind: 'reopen', id: 'p' }),
    );

    expect(
      find(
        applyWorkOperation(reopened.items, { kind: 'create', item: item('c', { parentId: 'p' }) }),
        'c',
      ).parentId,
    ).toBe('p');
  });
});

describe('不得重开终态父项的子项', () => {
  it('父项仍是终态时重开子项被拒，且说明须先重开父项', () => {
    const items = [
      item('p', { status: 'done' }),
      item('c', { parentId: 'p', status: 'cancelled' }),
    ];

    const rejected = expectReject(
      applyWorkOperation(items, { kind: 'reopen', id: 'c' }),
      'parent-terminal',
    );
    expect(rejected.details?.conflictingId).toBe('p');
  });

  it('自顶向下重开是通的：先父后子', () => {
    const items = [
      item('p', { status: 'done' }),
      item('c', { parentId: 'p', status: 'cancelled' }),
    ];

    const result = applyWorkOperations(items, [
      { kind: 'reopen', id: 'p' },
      { kind: 'reopen', id: 'c' },
    ]);

    expect(find(result, 'p').status).toBe('pending');
    expect(find(result, 'c').status).toBe('pending');
  });

  it('父项不是终态时子项照常重开', () => {
    const items = [item('p'), item('c', { parentId: 'p', status: 'failed' })];

    expect(find(applyWorkOperation(items, { kind: 'reopen', id: 'c' }), 'c').status).toBe(
      'pending',
    );
  });

  it('根项没有父项，重开不受影响', () => {
    expect(
      find(applyWorkOperation([item('a', { status: 'done' })], { kind: 'reopen', id: 'a' }), 'a')
        .status,
    ).toBe('pending');
  });
});

// ── 9.4 跨作用域后代不参与 ────────────────────────────────────────────────

describe('跨作用域的后代既不参与判定，也不被级联', () => {
  /** 工作区父项下挂着某次会话的会话作用域子项——`widerThan` 允许这个方向。 */
  const mixed = (): WorkItem[] => [
    item('wsRoot', { scope: 'workspace' }),
    item('wsChild', { parentId: 'wsRoot', scope: 'workspace', status: 'done' }),
    item('sessChild', { parentId: 'wsRoot', scope: 'session', status: 'in_progress' }),
    item('sessGrand', { parentId: 'sessChild', scope: 'session' }),
  ];

  it('父项置 done 不因跨作用域子项被拒', () => {
    expect(find(applyWorkOperation(mixed(), finish('wsRoot', 'done')), 'wsRoot').status).toBe(
      'done',
    );
  });

  it('父项置 cancelled 也不改动跨作用域子项', () => {
    // 规则必须**读者无关**：会话 B 看不见会话 A 的会话子项，若它们参与判定，
    // A 下次 load 重放这条记录就会撞上新规则而炸开，且自愈不了。
    const result = applyWorkOperation(mixed(), finish('wsRoot', 'cancelled'));

    expect(find(result, 'sessChild').status).toBe('in_progress');
    expect(find(result, 'sessGrand').status).toBe('pending');
    expect(expectOk(result).cascaded ?? []).toEqual([]);
  });

  it('跨作用域那一层以下整棵剪掉：同域的孙子若挂在异域子项下也不参与', () => {
    const items = [
      item('wsRoot', { scope: 'workspace' }),
      item('sessMid', { parentId: 'wsRoot', scope: 'session' }),
      // 数据上到得了（读回一份旧记录）；判定不该穿过 sessMid 去够它。
      item('wsDeep', { parentId: 'sessMid', scope: 'workspace' }),
    ];

    const result = applyWorkOperation(items, finish('wsRoot', 'cancelled'));

    expect(find(result, 'wsDeep').status).toBe('pending');
  });

  it('同域的兄弟照常参与，异域的不参与，两者共存于一次操作', () => {
    // 剪的是"跨作用域"这件事，不是"有子项"这件事：同一次级联里，同域的那个照收不误。
    const items = [
      item('wsRoot', { scope: 'workspace' }),
      item('wsOpen', { parentId: 'wsRoot', scope: 'workspace' }),
      item('sessOpen', { parentId: 'wsRoot', scope: 'session' }),
    ];

    const result = expectOk(applyWorkOperation(items, finish('wsRoot', 'cancelled')));

    expect(result.cascaded).toEqual(['wsOpen']);
    expect(find(result, 'sessOpen').status).toBe('pending');
  });

  it('建子项与重开也按同域判：终态工作区父项下建会话子项放行', () => {
    // 与上一条同一条理由。异域子项本来就能在终态父项下活着（父项进终态不动它们），
    // 那么禁止再建一个、或禁止重开一个已终结的，就是自相矛盾的两套规则。
    const items = [item('wsRoot', { scope: 'workspace', status: 'done' })];

    expect(
      find(
        applyWorkOperation(items, {
          kind: 'create',
          item: item('sess', { parentId: 'wsRoot', scope: 'session' }),
        }),
        'sess',
      ).scope,
    ).toBe('session');

    const withDead = [
      item('wsRoot', { scope: 'workspace', status: 'done' }),
      item('sess', { parentId: 'wsRoot', scope: 'session', status: 'cancelled' }),
    ];
    expect(find(applyWorkOperation(withDead, { kind: 'reopen', id: 'sess' }), 'sess').status).toBe(
      'pending',
    );
  });
});

// ── 9.8 级联在 applyWorkOperation 内部完成，纯函数性质不破 ────────────────

describe('级联不破坏纯函数性质', () => {
  const tree = (): WorkItem[] => [
    item('root'),
    item('mid', { parentId: 'root', status: 'in_progress' }),
    item('leaf', { parentId: 'mid', status: 'blocked', blockReason: askUser }),
  ];

  it('不就地改写入参', () => {
    const input = tree();
    const before = structuredClone(input);

    applyWorkOperation(input, finish('root', 'cancelled'));
    applyWorkOperation(input, finish('root', 'done'));

    expect(input).toEqual(before);
  });

  it('同样的入参跑两次，结果逐字相同（含级联与拒绝两条路径）', () => {
    for (const op of [finish('root', 'cancelled'), finish('root', 'done')]) {
      expect(JSON.stringify(applyWorkOperation(tree(), op))).toBe(
        JSON.stringify(applyWorkOperation(tree(), op)),
      );
    }
  });

  it('级联发生在一次操作内部，不外泄成额外的操作让调用方补跑', () => {
    // 外泄的话，写路径就得"记得把级联那批也落一次盘"，而漏掉不会有任何地方报错。
    const result = expectOk(applyWorkOperation(tree(), finish('root', 'cancelled')));

    expect(result.items.filter((entry) => entry.status !== 'cancelled')).toEqual([]);
  });

  it('批量里的级联逐条累计到 changed 与 cascaded', () => {
    const result = expectOk(
      applyWorkOperations(
        [item('a'), item('ac', { parentId: 'a' }), item('b'), item('bc', { parentId: 'b' })],
        [finish('a', 'cancelled'), finish('b', 'failed')],
      ),
    );

    expect(result.cascaded).toEqual(['ac', 'bc']);
    expect(result.changed).toEqual(['a', 'ac', 'b', 'bc']);
  });
});

// ── 9.11 重放兼容：旧历史必须炸开，不许静默修正 ───────────────────────────

describe('重放兼容', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root !== undefined) {
      await rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  /** 一份**按旧规则写下**的历史：父项 done，子项还在 pending。 */
  async function writeLegacyHistory(): Promise<{
    readonly session: { sessionId: string; streamId: string; store: EventStore<unknown> };
    readonly workspaceStore: EventStore<unknown>;
  }> {
    root = await mkdtemp(path.join(tmpdir(), 'topos-work-legacy-'));
    const session = {
      sessionId: 'sess-legacy',
      streamId: 'sess-legacy',
      store: createLocalEventStore({
        root: path.join(root, 'session-work'),
      }) as EventStore<unknown>,
    };
    const workspaceStore = createLocalEventStore({ root }) as EventStore<unknown>;
    // 旧规则 = 那时的 `applyWorkOperation` 根本不看后代。用一个同形状的替身写下这段历史，
    // 它落的记录与当年一模一样。
    const legacyApply = (items: readonly WorkItem[], op: WorkOperation): WorkApplyResult => {
      if (op.kind === 'create') {
        return { ok: true, items: [...items, op.item], changed: [op.item.id] };
      }
      if (op.kind !== 'update') {
        return { ok: true, items, changed: [] };
      }
      return {
        ok: true,
        items: items.map((entry) =>
          entry.id === op.id ? { ...entry, status: op.status ?? entry.status } : entry,
        ),
        changed: [op.id],
      };
    };
    const legacy = createWorkStore({ session, workspaceStore, applyOperation: legacyApply });
    await legacy.apply([
      { kind: 'create', item: item('p') },
      { kind: 'create', item: item('c', { parentId: 'p' }) },
      finish('p', 'done'),
    ]);
    return { session, workspaceStore };
  }

  it('已落盘的「父 done + 子 pending」历史让 load() 报错，而不是被静默修正', async () => {
    // 这是一次**破坏性的读取规则变更**，P5 尚无生产部署因而接受。但它必须**炸**：
    // 静默跳过那条记录等于悄悄改写历史，此后每次读都可能得到不同的树，而没人会发现。
    const { session, workspaceStore } = await writeLegacyHistory();

    const store = createWorkStore({
      session,
      workspaceStore,
      applyOperation: applyWorkOperation,
    });

    await expect(store.load()).rejects.toBeInstanceOf(WorkError);
    await expect(store.load()).rejects.toMatchObject({ code: 'open-children' });
  });

  it('报错里说得出是哪条记录被拒，否则运维无从下手', async () => {
    const { session, workspaceStore } = await writeLegacyHistory();
    const store = createWorkStore({ session, workspaceStore, applyOperation: applyWorkOperation });

    const error = await store.load().then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(WorkError);
    expect((error as Error).message).toContain('重放');
  });
});
