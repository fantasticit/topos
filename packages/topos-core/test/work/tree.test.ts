/**
 * tasks 1.1–1.7：工作项树的不变量与状态机。
 *
 * 本文件只测**纯逻辑**：吃一份集合 + 一次操作，吐新集合或拒绝理由。没有任何 I/O 替身，
 * 因为被测模块根本不认识存储与事件总线——这正是它要保持的性质。
 *
 * 断言一律钉在**拒绝码**上而不是文案上（与工具面同规矩：调用方靠码分流）。唯一例外是
 * `layer-busy` 的 message 里必须出现占位者的标识：契约里没有别的字段能承载「是哪一项占着」，
 * 而只说一句「忙」的话，模型只会原地重试。断言的是标识出现与否，不是措辞。
 */
import { describe, expect, it } from 'vitest';

import { applyWorkOperation, applyWorkOperations, findBlockedBy, resumeBlocked } from '@/work/tree';
import type {
  BlockReason,
  WorkApplyResult,
  WorkItem,
  WorkOperation,
  WorkRejectionCode,
  WorkStatus,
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

function expectReject(result: WorkApplyResult, code: WorkRejectionCode): string {
  if (result.ok) {
    throw new Error(`期望被拒（${code}），实际通过`);
  }
  expect(result.code).toBe(code);
  return result.message;
}

function find(result: WorkApplyResult, id: string): WorkItem {
  const found = expectOk(result).items.find((entry) => entry.id === id);
  if (found === undefined) {
    throw new Error(`结果集里没有 ${id}`);
  }
  return found;
}

function start(id: string): WorkOperation {
  return { kind: 'update', id, status: 'in_progress' };
}

// ── 1.1 同层单一进行中 ────────────────────────────────────────────────────

describe('同层单一进行中', () => {
  it('同层已有进行中的项时，把兄弟置为进行中被拒，且理由里指名占位者', () => {
    // 占位者的标题刻意不含它的标识：断言 message 里出现的是**标识**，不是恰好撞上的标题。
    const items = [
      item('p', { parentId: undefined }),
      item('a', { parentId: 'p', status: 'in_progress', title: '占位者' }),
      item('b', { parentId: 'p' }),
    ];

    const message = expectReject(applyWorkOperation(items, start('b')), 'layer-busy');

    // 没有这个标识，模型不知道该去推进谁，只会对同一项原地重试。
    expect(message).toContain('a');
  });

  it('建项也绕不过去：直接建一个进行中的兄弟同样被拒', () => {
    const items = [item('p'), item('a', { parentId: 'p', status: 'in_progress', title: '占位者' })];

    const message = expectReject(
      applyWorkOperation(items, {
        kind: 'create',
        item: item('b', { parentId: 'p', status: 'in_progress' }),
      }),
      'layer-busy',
    );

    expect(message).toContain('a');
  });

  it('根层同样受约束——两个根项不能同时进行中', () => {
    const items = [item('a', { status: 'in_progress' }), item('b')];

    expectReject(applyWorkOperation(items, start('b')), 'layer-busy');
  });

  it('已在进行中的项被再次置为进行中不算自己撞自己', () => {
    const items = [item('a', { status: 'in_progress' })];

    expect(expectOk(applyWorkOperation(items, start('a'))).changed).toEqual([]);
  });

  it('层是「同一父项下的兄弟」：不同父项下各有一个进行中互不干涉', () => {
    const items = [
      item('p1'),
      item('p2'),
      item('a', { parentId: 'p1', status: 'in_progress' }),
      item('b', { parentId: 'p2' }),
    ];

    expect(find(applyWorkOperation(items, start('b')), 'b').status).toBe('in_progress');
  });

  it('受阻的项不占名额——它让出去正是受阻的意义', () => {
    const items = [
      item('p'),
      item('a', { parentId: 'p', status: 'blocked', blockReason: askUser }),
      item('b', { parentId: 'p' }),
    ];

    expect(find(applyWorkOperation(items, start('b')), 'b').status).toBe('in_progress');
  });

  it('终态的项不占名额', () => {
    const items = [
      item('p'),
      item('a', { parentId: 'p', status: 'done' }),
      item('b', { parentId: 'p' }),
    ];

    expect(find(applyWorkOperation(items, start('b')), 'b').status).toBe('in_progress');
  });
});

// ── 1.2 该层标记可并行 ────────────────────────────────────────────────────

describe('该层被标记为可并行时放行', () => {
  it('标记挂在父项上：父项 parallelChildren 为真时同层多个进行中被允许', () => {
    const items = [
      item('p', { parallelChildren: true }),
      item('a', { parentId: 'p', status: 'in_progress' }),
      item('b', { parentId: 'p' }),
    ];

    expect(find(applyWorkOperation(items, start('b')), 'b').status).toBe('in_progress');
  });

  it('标记只放宽自己的子层，不放宽自己所在的层', () => {
    // a、b 都声明了 parallelChildren，但它们是**根层的兄弟**：这个标记管的是各自的子项。
    // 根层没有父项可挂标记，因此根层恒为串行——要并行就建一个父项把它们收进去。
    const items = [
      item('a', { status: 'in_progress', parallelChildren: true }),
      item('b', { parallelChildren: true }),
    ];

    expectReject(applyWorkOperation(items, start('b')), 'layer-busy');
  });

  it('父项标记为假与不标记等价', () => {
    const items = [
      item('p', { parallelChildren: false }),
      item('a', { parentId: 'p', status: 'in_progress' }),
      item('b', { parentId: 'p' }),
    ];

    expectReject(applyWorkOperation(items, start('b')), 'layer-busy');
  });
});

// ── 1.3 状态机 ────────────────────────────────────────────────────────────

/**
 * 期望的合法跳变矩阵。**刻意在测试里重写一遍**而不是从实现里 import：
 * 从实现导入的话，把实现的表改坏时测试会跟着一起坏掉，等于什么都没测。
 */
const LEGAL: Record<WorkStatus, readonly WorkStatus[]> = {
  pending: ['pending', 'in_progress', 'blocked', 'done', 'failed', 'cancelled'],
  in_progress: ['pending', 'in_progress', 'blocked', 'done', 'failed', 'cancelled'],
  blocked: ['pending', 'in_progress', 'blocked', 'done', 'failed', 'cancelled'],
  done: [],
  failed: [],
  cancelled: [],
};

describe('状态跳变', () => {
  const all = Object.keys(LEGAL) as WorkStatus[];

  for (const from of all) {
    for (const to of all) {
      const legal = LEGAL[from].includes(to);
      it(`${from} → ${to} ${legal ? '被接受' : '被拒'}`, () => {
        const base =
          from === 'blocked'
            ? item('a', { status: from, blockReason: askUser })
            : item('a', { status: from });
        const op: WorkOperation =
          to === 'blocked'
            ? { kind: 'update', id: 'a', status: to, blockReason: askUser }
            : { kind: 'update', id: 'a', status: to };

        const result = applyWorkOperation([base], op);

        if (legal) {
          expect(find(result, 'a').status).toBe(to);
        } else {
          expectReject(result, 'illegal-transition');
        }
      });
    }
  }

  it('终态回到进行中必须走 reopen，一次普通 update 混不过去', () => {
    const items = [item('a', { status: 'done' })];

    expectReject(applyWorkOperation(items, start('a')), 'illegal-transition');

    const reopened = find(applyWorkOperation(items, { kind: 'reopen', id: 'a' }), 'a');
    expect(reopened.status).toBe('pending');
    // 重开只取消终结，不顺手占住该层名额：要不要开工是下一个决定。
    expect(find(applyWorkOperation([reopened], start('a')), 'a').status).toBe('in_progress');
  });

  it('reopen 只改状态，其余字段一字不动', () => {
    // 标题前后刻意留空格：这样"顺手规整一下"这类改写也会被这条断言逮到。
    const original = item('a', {
      status: 'failed',
      parentId: undefined,
      title: '  前后有空格  ',
      detail: '细节',
      required: true,
      needsApproval: true,
      scope: 'workspace',
      assignee: { kind: 'job', command: 'build' },
      origin: { kind: 'workflow', ref: 'w#1' },
      sessions: ['s1'],
    });

    const reopened = find(applyWorkOperation([original], { kind: 'reopen', id: 'a' }), 'a');

    expect({ ...reopened, status: 'failed' as const }).toEqual(original);
  });

  it('reopen 一个非终态的项被拒——它没有需要取消的终结', () => {
    expectReject(
      applyWorkOperation([item('a', { status: 'in_progress' })], { kind: 'reopen', id: 'a' }),
      'illegal-transition',
    );
  });

  it('reopen 顺手把残留的受阻原因清掉', () => {
    // 终态项本不该带受阻原因；读回一条历史记录时带着，重开不能把这条过期信息放回流通。
    const stale = item('a', { status: 'cancelled', blockReason: askUser });

    expect(
      find(applyWorkOperation([stale], { kind: 'reopen', id: 'a' }), 'a').blockReason,
    ).toBeUndefined();
  });

  it('终态项的非状态字段仍可修订', () => {
    const items = [item('a', { status: 'done' })];

    expect(
      find(applyWorkOperation(items, { kind: 'update', id: 'a', detail: '复盘' }), 'a').detail,
    ).toBe('复盘');
  });

  it('操作不存在的项返回 not-found', () => {
    const ops: WorkOperation[] = [
      { kind: 'update', id: 'x', status: 'done' },
      { kind: 'reopen', id: 'x' },
      { kind: 'rescope', id: 'x', scope: 'workspace' },
    ];
    for (const op of ops) {
      expectReject(applyWorkOperation([item('a')], op), 'not-found');
    }
  });

  it('未知状态值走 invalid-input 而不是被当成合法跳变放行', () => {
    const op = { kind: 'update', id: 'a', status: 'paused' } as unknown as WorkOperation;

    expectReject(applyWorkOperation([item('a')], op), 'invalid-input');
  });
});

// ── 1.4 受阻原因结构化 ────────────────────────────────────────────────────

describe('受阻原因', () => {
  it('置为受阻必须带原因，且原因是带可定位标识的结构化数据', () => {
    expectReject(
      applyWorkOperation([item('a')], { kind: 'update', id: 'a', status: 'blocked' }),
      'invalid-input',
    );

    const blocked = find(
      applyWorkOperation([item('a')], {
        kind: 'update',
        id: 'a',
        status: 'blocked',
        blockReason: askUser,
      }),
      'a',
    );
    expect(blocked.blockReason).toEqual({ kind: 'awaiting-user', requestId: 'req-1' });
  });

  it('建项时置为受阻同样必须带原因', () => {
    expectReject(
      applyWorkOperation([], { kind: 'create', item: item('a', { status: 'blocked' }) }),
      'invalid-input',
    );
  });

  it('定位标识为空的原因被拒——空标识等于没有原因，自动恢复永远找不到它', () => {
    const empty: BlockReason[] = [
      { kind: 'awaiting-user', requestId: '' },
      { kind: 'awaiting-dependency', workId: '  ' },
      { kind: 'awaiting-approval', approvalId: '' },
      { kind: 'awaiting-quota', resource: '' },
    ];
    for (const blockReason of empty) {
      expectReject(
        applyWorkOperation([item('a')], {
          kind: 'update',
          id: 'a',
          status: 'blocked',
          blockReason,
        }),
        'invalid-input',
      );
    }
  });

  it('未知的受阻原因类型被拒', () => {
    const blockReason = { kind: 'awaiting-weather' } as unknown as BlockReason;

    expectReject(
      applyWorkOperation([item('a')], { kind: 'update', id: 'a', status: 'blocked', blockReason }),
      'invalid-input',
    );
  });

  it('配额原因的重试间隔必须是非负有限数，编不出来就别给', () => {
    const bad = { kind: 'awaiting-quota', resource: 'tokens', retryAfterMs: -1 } as BlockReason;

    expectReject(
      applyWorkOperation([item('a')], {
        kind: 'update',
        id: 'a',
        status: 'blocked',
        blockReason: bad,
      }),
      'invalid-input',
    );

    const good: BlockReason = { kind: 'awaiting-quota', resource: 'tokens', retryAfterMs: 1_000 };
    expect(
      find(
        applyWorkOperation([item('a')], {
          kind: 'update',
          id: 'a',
          status: 'blocked',
          blockReason: good,
        }),
        'a',
      ).blockReason,
    ).toEqual(good);
  });

  it('离开受阻时原因被清掉——留着就是一条过期的谎话', () => {
    const blocked = item('a', { status: 'blocked', blockReason: askUser });

    for (const to of ['pending', 'in_progress', 'done', 'failed', 'cancelled'] as const) {
      const next = find(
        applyWorkOperation([blocked], { kind: 'update', id: 'a', status: to }),
        'a',
      );
      expect(next.status).toBe(to);
      expect(next.blockReason).toBeUndefined();
    }
  });

  it('停留在受阻状态时原因保留，也可以换一条新的', () => {
    const blocked = item('a', { status: 'blocked', blockReason: askUser });

    expect(
      find(applyWorkOperation([blocked], { kind: 'update', id: 'a', detail: 'x' }), 'a')
        .blockReason,
    ).toEqual(askUser);

    const next: BlockReason = { kind: 'awaiting-approval', approvalId: 'ap-9' };
    expect(
      find(
        applyWorkOperation([blocked], {
          kind: 'update',
          id: 'a',
          status: 'blocked',
          blockReason: next,
        }),
        'a',
      ).blockReason,
    ).toEqual(next);
  });

  it('给非受阻状态附原因被拒——那是一条自相矛盾的记录', () => {
    expectReject(
      applyWorkOperation([item('a')], {
        kind: 'update',
        id: 'a',
        status: 'in_progress',
        blockReason: askUser,
      }),
      'invalid-input',
    );

    expectReject(
      applyWorkOperation([], {
        kind: 'create',
        item: item('a', { status: 'pending', blockReason: askUser }),
      }),
      'invalid-input',
    );
  });

  it('置为受阻的同时显式清空原因被拒', () => {
    expectReject(
      applyWorkOperation([item('a')], {
        kind: 'update',
        id: 'a',
        status: 'blocked',
        blockReason: null,
      }),
      'invalid-input',
    );
  });
});

// ── 1.5 条件满足后的恢复 ──────────────────────────────────────────────────

describe('受阻条件满足后的恢复', () => {
  const tree = (): WorkItem[] => [
    item('dep'),
    item('waitUser', {
      status: 'blocked',
      blockReason: { kind: 'awaiting-user', requestId: 'q1' },
    }),
    item('waitOther', {
      status: 'blocked',
      blockReason: { kind: 'awaiting-user', requestId: 'q2' },
    }),
    item('waitDep', {
      status: 'blocked',
      blockReason: { kind: 'awaiting-dependency', workId: 'dep' },
    }),
  ];

  it('用户应答后据 requestId 定位并恢复为可执行，等别的应答的项不动', () => {
    const items = tree();

    const located = findBlockedBy(items, { kind: 'awaiting-user', requestId: 'q1' });
    expect(located.map((entry) => entry.id)).toEqual(['waitUser']);

    const result = resumeBlocked(items, { kind: 'awaiting-user', requestId: 'q1' });
    expect(expectOk(result).changed).toEqual(['waitUser']);
    expect(find(result, 'waitUser').status).toBe('pending');
    expect(find(result, 'waitUser').blockReason).toBeUndefined();
    expect(find(result, 'waitOther').status).toBe('blocked');
  });

  it('依赖项完成后据 workId 定位并恢复它的等待者', () => {
    const done = expectOk(
      applyWorkOperation(tree(), { kind: 'update', id: 'dep', status: 'done' }),
    );

    const result = resumeBlocked(done.items, { kind: 'awaiting-dependency', workId: 'dep' });

    expect(find(result, 'waitDep').status).toBe('pending');
    expect(find(result, 'waitDep').blockReason).toBeUndefined();
  });

  it('恢复落到待办而不是进行中——占不占该层名额是另一个决定', () => {
    const items = [
      item('p'),
      item('busy', { parentId: 'p', status: 'in_progress' }),
      item('waiting', {
        parentId: 'p',
        status: 'blocked',
        blockReason: { kind: 'awaiting-approval', approvalId: 'ap-1' },
      }),
    ];

    // 若恢复直接置为进行中，这里就会与 busy 撞车；同层单一进行中的不变量不会为恢复让路。
    const result = resumeBlocked(items, { kind: 'awaiting-approval', approvalId: 'ap-1' });
    expect(find(result, 'waiting').status).toBe('pending');
    expect(find(result, 'busy').status).toBe('in_progress');
  });

  it('同一条件上等着的多项一并恢复', () => {
    const items = [
      item('a', { status: 'blocked', blockReason: { kind: 'awaiting-quota', resource: 'tok' } }),
      item('b', { status: 'blocked', blockReason: { kind: 'awaiting-quota', resource: 'tok' } }),
      item('c', { status: 'blocked', blockReason: { kind: 'awaiting-quota', resource: 'rpm' } }),
    ];

    const result = resumeBlocked(items, { kind: 'awaiting-quota', resource: 'tok' });

    expect(expectOk(result).changed).toEqual(['a', 'b']);
    expect(find(result, 'c').status).toBe('blocked');
  });

  it('没有项在等这个条件时不算错误，只是什么都不变', () => {
    const items = tree();

    const result = resumeBlocked(items, { kind: 'awaiting-user', requestId: '没人等的' });

    expect(expectOk(result).changed).toEqual([]);
    expect(expectOk(result).items).toEqual(items);
  });

  it('只恢复真正受阻的项：终态项残留的过期原因不会把它复活', () => {
    const items = [
      item('zombie', {
        status: 'cancelled',
        blockReason: { kind: 'awaiting-user', requestId: 'q1' },
      }),
    ];

    expect(findBlockedBy(items, { kind: 'awaiting-user', requestId: 'q1' })).toEqual([]);
    expect(
      expectOk(resumeBlocked(items, { kind: 'awaiting-user', requestId: 'q1' })).changed,
    ).toEqual([]);
  });

  it('原因类型不同但标识相同不算匹配', () => {
    const items = [
      item('a', { status: 'blocked', blockReason: { kind: 'awaiting-approval', approvalId: 'x' } }),
    ];

    expect(findBlockedBy(items, { kind: 'awaiting-user', requestId: 'x' })).toEqual([]);
  });
});

// ── 1.6 树的完整性 ────────────────────────────────────────────────────────

describe('树的完整性', () => {
  it('父项不存在被拒', () => {
    expectReject(
      applyWorkOperation([item('a')], {
        kind: 'create',
        item: item('b', { parentId: '不存在' }),
      }),
      'parent-missing',
    );
  });

  it('标识重复被拒', () => {
    expectReject(
      applyWorkOperation([item('a')], { kind: 'create', item: item('a') }),
      'duplicate-id',
    );
  });

  it('入参集合自身就有重复标识时直接被拒，而不是让后一条静默盖掉前一条', () => {
    expectReject(
      applyWorkOperation([item('a'), item('a', { title: '另一个' })], {
        kind: 'create',
        item: item('b'),
      }),
      'duplicate-id',
    );
  });

  it('挂靠自身成环被拒（报的是成环，不是父项不存在——后者会诱导去建一个它自己）', () => {
    expectReject(
      applyWorkOperation([], { kind: 'create', item: item('a', { parentId: 'a' }) }),
      'cycle',
    );
  });

  it('挂在一个反过来指向自己的项下面成环被拒', () => {
    // 读回一条把 parentId 指向尚未出现的 'new' 的记录；此时建 'new' 并挂在 'old' 下就闭环了。
    const items = [item('old', { parentId: 'new' })];

    expectReject(
      applyWorkOperation(items, { kind: 'create', item: item('new', { parentId: 'old' }) }),
      'cycle',
    );
  });

  it('入参集合里已经存在的环被拒，而不是在祖先链上死循环', () => {
    const items = [item('a', { parentId: 'b' }), item('b', { parentId: 'a' })];

    expectReject(
      applyWorkOperation(items, { kind: 'create', item: item('c', { parentId: 'a' }) }),
      'cycle',
    );
  });

  it('子项作用域比父项宽被拒：工作区级的项不能挂在会话级的项下面', () => {
    const items = [item('p', { scope: 'session' })];

    expectReject(
      applyWorkOperation(items, {
        kind: 'create',
        item: item('c', { parentId: 'p', scope: 'workspace' }),
      }),
      'scope-mismatch',
    );
  });

  it('子项作用域比父项窄是允许的', () => {
    const items = [item('p', { scope: 'workspace' })];

    expect(
      find(
        applyWorkOperation(items, {
          kind: 'create',
          item: item('c', { parentId: 'p', scope: 'session' }),
        }),
        'c',
      ).scope,
    ).toBe('session');
  });

  it('空标识、空标题、未知作用域一律 invalid-input', () => {
    const bad: WorkItem[] = [
      item(' ', {}),
      item('a', { title: '   ' }),
      item('a', { scope: 'global' as unknown as WorkItem['scope'] }),
    ];
    for (const entry of bad) {
      expectReject(applyWorkOperation([], { kind: 'create', item: entry }), 'invalid-input');
    }

    expectReject(
      applyWorkOperation([item('a')], { kind: 'update', id: 'a', title: '' }),
      'invalid-input',
    );
  });
});

// ── 1.7 rescope 只改作用域 ────────────────────────────────────────────────

describe('rescope', () => {
  it('只改作用域：标识与其余字段一字不动', () => {
    const original = item('a', {
      title: '  前后有空格  ',
      detail: '细节',
      status: 'in_progress',
      required: true,
      assignee: { kind: 'job', command: 'build' },
      origin: { kind: 'user' },
      sessions: ['s1', 's2'],
      parallelChildren: true,
    });

    const next = find(
      applyWorkOperation([original], { kind: 'rescope', id: 'a', scope: 'workspace' }),
      'a',
    );

    expect(next.scope).toBe('workspace');
    expect({ ...next, scope: 'session' as const }).toEqual(original);
  });

  it('提升到工作区时不能越过会话级的父项', () => {
    const items = [item('p', { scope: 'session' }), item('c', { parentId: 'p' })];

    expectReject(
      applyWorkOperation(items, { kind: 'rescope', id: 'c', scope: 'workspace' }),
      'scope-mismatch',
    );
  });

  it('把父项降到会话级会让工作区级的子项变宽，同样被拒', () => {
    const items = [
      item('p', { scope: 'workspace' }),
      item('c', { parentId: 'p', scope: 'workspace' }),
    ];

    expectReject(
      applyWorkOperation(items, { kind: 'rescope', id: 'p', scope: 'session' }),
      'scope-mismatch',
    );
  });

  it('改成同一个作用域是空操作，不谎报变更', () => {
    const items = [item('a', { scope: 'session' })];

    expect(
      expectOk(applyWorkOperation(items, { kind: 'rescope', id: 'a', scope: 'session' })).changed,
    ).toEqual([]);
  });

  it('未知作用域被拒', () => {
    const op = { kind: 'rescope', id: 'a', scope: 'global' } as unknown as WorkOperation;

    expectReject(applyWorkOperation([item('a')], op), 'invalid-input');
  });
});

// ── 1.8 纯函数 ────────────────────────────────────────────────────────────

describe('纯函数', () => {
  const items = (): WorkItem[] => [
    item('p'),
    item('a', { parentId: 'p', status: 'blocked', blockReason: askUser }),
    item('b', { parentId: 'p' }),
  ];

  it('同样的入参跑两次，结果逐字相同', () => {
    const op: WorkOperation = { kind: 'update', id: 'a', status: 'in_progress' };

    const first = applyWorkOperation(items(), op);
    const second = applyWorkOperation(items(), op);

    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it('不就地改写传入的集合与元素', () => {
    const input = items();
    const before = structuredClone(input);

    applyWorkOperation(input, { kind: 'update', id: 'a', status: 'done' });
    applyWorkOperation(input, { kind: 'create', item: item('c', { parentId: 'p' }) });
    applyWorkOperation(input, { kind: 'rescope', id: 'b', scope: 'workspace' });
    resumeBlocked(input, { kind: 'awaiting-user', requestId: 'req-1' });

    expect(input).toEqual(before);
    expect(input).toHaveLength(3);
  });

  it('返回的是新数组，不是入参那一个', () => {
    const input = items();

    const result = expectOk(applyWorkOperation(input, { kind: 'update', id: 'b', status: 'done' }));

    expect(result.items).not.toBe(input);
    expect(result.items.map((entry) => entry.id)).toEqual(['p', 'a', 'b']);
  });

  it('被拒时不产生任何集合，调用方拿不到半成品', () => {
    const result = applyWorkOperation(items(), { kind: 'update', id: 'x', status: 'done' });

    expect(result).toEqual({ ok: false, code: 'not-found', message: expect.any(String) });
  });
});

// ── 批量：一次拒绝，整批不落地 ────────────────────────────────────────────

describe('批量操作', () => {
  it('按顺序折叠，后一条看得见前一条的结果', () => {
    const result = applyWorkOperations(
      [],
      [
        { kind: 'create', item: item('p') },
        { kind: 'create', item: item('c', { parentId: 'p' }) },
        { kind: 'update', id: 'c', status: 'in_progress' },
      ],
    );

    expect(find(result, 'c').status).toBe('in_progress');
    expect(expectOk(result).changed).toEqual(['p', 'c', 'c']);
  });

  it('中途被拒则整批不落地——半棵树比没有树更糟', () => {
    const input = [item('a')];

    const result = applyWorkOperations(input, [
      { kind: 'update', id: 'a', status: 'in_progress' },
      { kind: 'create', item: item('b', { parentId: '不存在' }) },
    ]);

    expectReject(result, 'parent-missing');
    expect(input[0]?.status).toBe('pending');
  });

  it('空批次是合法调用，不是异常', () => {
    const input = [item('a')];

    const result = applyWorkOperations(input, []);

    expect(expectOk(result).items).toEqual(input);
    expect(expectOk(result).changed).toEqual([]);
  });

  it('未知的操作种类被拒而不是被静默忽略', () => {
    const op = { kind: 'reparent', id: 'a' } as unknown as WorkOperation;

    expectReject(applyWorkOperation([item('a')], op), 'invalid-input');
  });
});
