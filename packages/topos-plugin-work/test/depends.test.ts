/**
 * `dependsOn` 的不变量：**第二张图**（`openspec/changes/topos-team-activity` 的 D1）。
 *
 * 与 `tree.test.ts` 同一条纪律：断言钉在**拒绝码**与结构化细节上，不钉文案。
 * 唯一被断言的"文本"是拒绝细节里那个标识——契约里正是它承载"撞上的是哪一项"，
 * 而只给一句中文的话，调用方只能去解析措辞。
 *
 * 三条校验各自的失败形态值得写在这里，它们是这份用例存在的理由：
 *
 *  - **成环**：所有项永远不就绪，一个不报错的死锁；
 *  - **跨作用域方向**：会话一没，工作区级那一项的前置永远不会 `done`，它永久卡死；
 *  - **悬空标识**：指向一个解析不到的前置，运行期一律判未满足，于是同样永久卡死。
 */
import { describe, expect, it } from 'vitest';

import { applyWorkOperation } from '@/tree';
import type { WorkApplyResult, WorkItem, WorkRejectionCode } from '@/types';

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

function expectOk(result: WorkApplyResult): Extract<WorkApplyResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(`期望通过，实际被拒：${result.code} ${result.message}`);
  }
  return result;
}

function expectReject(
  result: WorkApplyResult,
  code: WorkRejectionCode,
): Extract<WorkApplyResult, { ok: false }> {
  if (result.ok) {
    throw new Error(`期望被拒（${code}），实际通过`);
  }
  expect(result.code).toBe(code);
  return result;
}

function creating(items: readonly WorkItem[], entry: WorkItem): WorkApplyResult {
  return applyWorkOperation(items, { kind: 'create', item: entry });
}

function find(result: WorkApplyResult, id: string): WorkItem {
  const found = expectOk(result).items.find((entry) => entry.id === id);
  if (found === undefined) {
    throw new Error(`结果集里没有 ${id}`);
  }
  return found;
}

// ── 悬空标识 ──────────────────────────────────────────────────────────────

describe('依赖的悬空标识', () => {
  it('前置不存在时建项被拒，且细节里指名那个前置', () => {
    const rejection = expectReject(
      creating([item('a')], item('b', { dependsOn: ['不存在'] })),
      'not-found',
    );

    // 没有这个标识，调用方不知道该去建谁，只会对同一份入参原地重试。
    expect(rejection.details?.conflictingId).toBe('不存在');
  });

  it('多个前置里只要有一个解析不到，整条声明就被拒', () => {
    const items = [item('t1'), item('t2')];

    const rejection = expectReject(
      creating(items, item('t3', { dependsOn: ['t1', '幽灵', 't2'] })),
      'not-found',
    );

    expect(rejection.details?.conflictingId).toBe('幽灵');
  });

  it('前置标识是空字符串被拒——空标识等于没有声明，且它永远解析不到', () => {
    expectReject(creating([item('a')], item('b', { dependsOn: ['   '] })), 'invalid-input');
  });

  it('前置都在时放行，且声明原样落下来', () => {
    const items = [item('t1'), item('t2')];

    expect(find(creating(items, item('t3', { dependsOn: ['t1', 't2'] })), 't3').dependsOn).toEqual([
      't1',
      't2',
    ]);
  });
});

// ── 成环 ──────────────────────────────────────────────────────────────────

describe('依赖成环（第二张图，父子那份检测一行都用不上）', () => {
  it('依赖自己被拒', () => {
    const rejection = expectReject(creating([], item('a', { dependsOn: ['a'] })), 'cycle');

    expect(rejection.details?.conflictingId).toBe('a');
  });

  it('两项互相依赖被拒', () => {
    // 读回一条把 dependsOn 指向尚未出现的 'new' 的记录；此时建 'new' 并依赖 'old' 就闭环了。
    const items = [item('old', { dependsOn: ['new'] })];

    expectReject(creating(items, item('new', { dependsOn: ['old'] })), 'cycle');
  });

  it('长环同样被拒：a → b → c → a', () => {
    const items = [item('a', { dependsOn: ['c'] }), item('b', { dependsOn: ['a'] })];

    expectReject(creating(items, item('c', { dependsOn: ['b'] })), 'cycle');
  });

  it('菱形不是环：两条链指向同一个前置照样放行', () => {
    // 这一条钉的是"父子那份 seen 集合抄不过来"：`parentId` 每个节点至多一条出边，
    // 于是"访问过第二次"就是环；依赖图上同一个前置被两条链共同指到是完全合法的形状。
    const items = [item('d'), item('a', { dependsOn: ['d'] }), item('b', { dependsOn: ['d'] })];

    expect(find(creating(items, item('c', { dependsOn: ['a', 'b'] })), 'c').dependsOn).toEqual([
      'a',
      'b',
    ]);
  });

  it('入参集合里已经存在的环被拒，而不是在依赖链上死循环', () => {
    const items = [item('a', { dependsOn: ['b'] }), item('b', { dependsOn: ['a'] })];

    expectReject(creating(items, item('c', { dependsOn: ['a'] })), 'cycle');
  });
});

// ── 跨作用域方向 ──────────────────────────────────────────────────────────

describe('依赖的跨作用域方向（与父子那条相同）', () => {
  it('会话级可以依赖工作区级——前置活得更久，不会先消失', () => {
    const items = [item('w', { scope: 'workspace' })];

    expect(
      find(creating(items, item('s', { scope: 'session', dependsOn: ['w'] })), 's').scope,
    ).toBe('session');
  });

  it('工作区级不许依赖会话级：会话一没，那个前置永远不会 done', () => {
    const items = [item('s', { scope: 'session' })];

    const rejection = expectReject(
      creating(items, item('w', { scope: 'workspace', dependsOn: ['s'] })),
      'scope-mismatch',
    );

    expect(rejection.details?.conflictingId).toBe('s');
  });

  it('同一作用域之间互相依赖不受限（两种作用域各一次）', () => {
    const sessions = [item('a'), item('b', { dependsOn: ['a'] })];
    expectOk(creating(sessions, item('c', { dependsOn: ['b'] })));

    const spaces = [item('x', { scope: 'workspace' })];
    expectOk(creating(spaces, item('y', { scope: 'workspace', dependsOn: ['x'] })));
  });
});

// ── rescope ───────────────────────────────────────────────────────────────

describe('rescope 那条路上同样生效（只堵建项挡不住）', () => {
  it('把依赖方提升上去会越过前置：会话级 A 依赖会话级 B，A 提升到工作区被拒', () => {
    const items = [item('b'), item('a', { dependsOn: ['b'] })];

    const rejection = expectReject(
      applyWorkOperation(items, { kind: 'rescope', id: 'a', scope: 'workspace' }),
      'scope-mismatch',
    );

    expect(rejection.details?.conflictingId).toBe('b');
  });

  it('反向也要看：把前置降窄，等于让依赖它的那些失去一个活得够久的前置', () => {
    const items = [
      item('b', { scope: 'workspace' }),
      item('a', { scope: 'workspace', dependsOn: ['b'] }),
    ];

    const rejection = expectReject(
      applyWorkOperation(items, { kind: 'rescope', id: 'b', scope: 'session' }),
      'scope-mismatch',
    );

    expect(rejection.details?.conflictingId).toBe('a');
  });

  it('合法方向的 rescope 照样放行：依赖方降窄到会话级', () => {
    const items = [
      item('b', { scope: 'workspace' }),
      item('a', { scope: 'workspace', dependsOn: ['b'] }),
    ];

    expect(
      find(applyWorkOperation(items, { kind: 'rescope', id: 'a', scope: 'session' }), 'a').scope,
    ).toBe('session');
  });

  it('rescope 到同一个作用域仍是空操作，带着依赖声明也不谎报变更', () => {
    const items = [item('b'), item('a', { dependsOn: ['b'] })];

    expect(
      expectOk(applyWorkOperation(items, { kind: 'rescope', id: 'a', scope: 'session' })).changed,
    ).toEqual([]);
  });

  it('rescope 路上的悬空前置同样被拒', () => {
    const items = [item('a', { dependsOn: ['幽灵'] })];

    expectReject(
      applyWorkOperation(items, { kind: 'rescope', id: 'a', scope: 'workspace' }),
      'not-found',
    );
  });

  it('rescope 路上的依赖环同样被拒——判据整份过，不挑着过', () => {
    // 这条路上的环**不会新生**（rescope 不动依赖图的边），因此这里拒的必然是一份读回来
    // 就已经坏了的树。作用域刻意不变：一个 2 环上的两项作用域必然相等，只要动其中一个，
    // 方向那一条会先红，环这一条就永远测不到。
    const items = [item('a', { dependsOn: ['b'] }), item('b', { dependsOn: ['a'] })];

    expectReject(
      applyWorkOperation(items, { kind: 'rescope', id: 'a', scope: 'session' }),
      'cycle',
    );
  });
});

// ── 老数据 ────────────────────────────────────────────────────────────────

describe('声明是声明：不随状态变化，也不影响老工作项', () => {
  it('没有 dependsOn 的项一条新校验都不过——老工作项逐字不变', () => {
    const items = [item('a', { scope: 'workspace' })];

    const created = find(creating(items, item('b', { parentId: 'a', scope: 'session' })), 'b');
    expect(created.dependsOn).toBeUndefined();
    expect(
      find(applyWorkOperation([item('a')], { kind: 'rescope', id: 'a', scope: 'workspace' }), 'a')
        .scope,
    ).toBe('workspace');
  });

  it('空的 dependsOn 与没有声明等价，不触发任何校验', () => {
    // 一个空数组去过成环 / 悬空那两道，本来就没有边可走；这条钉住"空声明不被当成异常"。
    expect(
      find(creating([], item('a', { scope: 'workspace', dependsOn: [] })), 'a').dependsOn,
    ).toEqual([]);
  });

  it('声明不被状态变化抹掉：受阻再回到待办，dependsOn 一字不差还在', () => {
    const items = [item('t1'), item('t2', { dependsOn: ['t1'] })];

    const blocked = expectOk(
      applyWorkOperation(items, {
        kind: 'update',
        id: 't2',
        status: 'blocked',
        blockReason: { kind: 'awaiting-dependency', workId: 't1' },
      }),
    ).items;
    const resumed = find(
      applyWorkOperation(blocked, { kind: 'update', id: 't2', status: 'pending' }),
      't2',
    );

    // `blockReason` 是"此刻卡在谁"，离开受阻时被清掉；`dependsOn` 是声明，不跟着走。
    expect(resumed.blockReason).toBeUndefined();
    expect(resumed.dependsOn).toEqual(['t1']);
  });
});
