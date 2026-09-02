/**
 * 增补八 · 工作项的增量同步帧与焦点帧（`topos-work-tree` tasks §6）。
 *
 * 四件事必须同时成立，缺一条这次增补就不该发生：
 *
 *  1. **同步是增量的**。一棵树有几十上百项，而一步通常只动一项；每步重发全量是
 *     一笔**按步数计**的固定开销，且它随树的规模线性放大——这正是本次增补要消掉的东西。
 *  2. **错过中间一帧有解，且解法不是新造的**。协议已有 `seq` 与 `resume{fromSeq}`：
 *     增量帧就是普通事件帧，补发走既有那条路；补不回来（`gap`）时服务端重发一份
 *     **基线**即可对齐——基线也只是同一个事件的退化形态，不是第三种机制。
 *  3. **焦点单独成帧**。焦点几乎每步都动，树结构很少动；捆在一起就等于每次移动焦点
 *     都要发一份空的结构增量，而那恰恰是最高频的那一类帧。
 *  4. 它属**次版本**增补：老端把两个新类型当未知，经 `$unknown` 原样接住并降级，
 *     且解码器没有因此多出任何新的必填校验。
 */
import { describe, expect, it } from 'vitest';

import { decodeServerFrame, encodeFrame } from '@/protocol/codec';
import { isAgentEventType, isUnknownAgentEvent, unknownAgentEvent } from '@/protocol/events';
import type { EventFrame } from '@/protocol/frames';
import { createServerJournal } from '@/protocol/seq';
import {
  isEmptyWorkDelta,
  workDeltaEvent,
  workFocusEvent,
  workSnapshotEvent,
} from '@/protocol/work';
import type { WorkDeltaEvent, WorkItemView } from '@/protocol/work';
import { applyWorkDelta, diffWorkItemViews } from '@/protocol/work-sync';
import { PROTOCOL_MAJOR_VERSION } from '@/protocol/version';

const head = { v: PROTOCOL_MAJOR_VERSION, runId: 'run-1', seq: 1, ts: 1 } as const;

const line = (raw: Record<string, unknown>): string => JSON.stringify(raw);

const item = (overrides: Partial<WorkItemView> = {}): WorkItemView => ({
  id: 'w-1',
  title: '把导出改成流式',
  status: 'pending',
  scope: 'session',
  assignee: 'self',
  ...overrides,
});

function eventOf(wire: string): unknown {
  const decoded = decodeServerFrame(wire);
  if (!decoded.ok) {
    throw new Error(`解码失败：${decoded.error.code}`);
  }
  if (decoded.frame.kind !== 'event') {
    throw new Error(`不是事件帧：${decoded.frame.kind}`);
  }
  return decoded.frame.event;
}

const frameOf = (event: WorkDeltaEvent | ReturnType<typeof workFocusEvent>): EventFrame => ({
  ...head,
  kind: 'event',
  event,
});

/** 应用一批增量；任何一次失步都直接让用例红——静默 upsert 正是本设计要防的事。 */
function replay(
  events: readonly WorkDeltaEvent[],
  from: readonly WorkItemView[] = [],
): readonly WorkItemView[] {
  return events.reduce<readonly WorkItemView[]>((state, event) => {
    const applied = applyWorkDelta(state, event);
    if (!applied.ok) {
      throw new Error(`失步：${applied.reason} @ ${applied.id}`);
    }
    return applied.items;
  }, from);
}

describe('增量同步帧 · 编解码往返', () => {
  it('新增 / 变更 / 删除三类变动在一帧里往返之后逐字段相等，且是协议已定义的类型', () => {
    const event = workDeltaEvent({
      added: [item({ id: 'w-2', parentId: 'w-1', title: '写基准' })],
      changed: [item({ status: 'in_progress' })],
      removed: ['w-0'],
    });

    expect(eventOf(encodeFrame(frameOf(event)))).toEqual(event);
    expect(isAgentEventType('work.delta')).toBe(true);
  });

  it('受阻项带得动"卡在什么上"与一个可定位的标识', () => {
    const event = workDeltaEvent({
      changed: [item({ status: 'blocked', blocked: { kind: 'awaiting-user', ref: 'req-7' } })],
    });

    expect(eventOf(encodeFrame(frameOf(event)))).toEqual(event);
  });

  it('空的那几类压根不写字段，而不是留一个空数组让消费者判空', () => {
    const event = workDeltaEvent({ changed: [item({ status: 'done' })] });

    expect(Object.keys(event).sort()).toEqual(['changed', 'type']);
  });
});

describe('增量而非全量 · 这是本次增补的全部理由', () => {
  const tree: readonly WorkItemView[] = Array.from({ length: 200 }, (_, index) =>
    item({ id: `w-${index}`, title: `第 ${index} 项：把这一段改写成流式` }),
  );

  it('一步只动一项时，帧里只有那一项——没变的兄弟一个都不出现', () => {
    const next = tree.map((one) => (one.id === 'w-7' ? { ...one, status: 'in_progress' } : one));

    const delta = diffWorkItemViews(tree, next as readonly WorkItemView[]);

    expect(delta.changed).toEqual([
      { ...item({ id: 'w-7' }), title: tree[7]?.title ?? '', status: 'in_progress' },
    ]);
    expect(Object.hasOwn(delta, 'added')).toBe(false);
    expect(Object.hasOwn(delta, 'removed')).toBe(false);
  });

  it('一次状态推进的线上开销与树的规模无关：增量帧比全量小两个数量级', () => {
    const next = tree.map((one) => (one.id === 'w-7' ? { ...one, status: 'done' } : one));

    const full = encodeFrame(frameOf(workSnapshotEvent(next as readonly WorkItemView[]))).length;
    const delta = encodeFrame(
      frameOf(diffWorkItemViews(tree, next as readonly WorkItemView[])),
    ).length;

    // 全量是**每步都要付**的；比例随树的规模继续放大，这里只钉住数量级。
    expect(delta * 50).toBeLessThan(full);
  });

  it('每个字段的变化都会被看见——漏比一个字段，界面就会停在一个过期的状态上', () => {
    const withoutBlocked = item({
      id: 'w-9',
      parentId: 'w-1',
      title: '标题',
      detail: '细节',
      status: 'blocked',
      scope: 'session',
      assignee: 'self',
    });
    const base: WorkItemView = {
      ...withoutBlocked,
      blocked: { kind: 'awaiting-user', ref: 'req-1' },
      waivers: [{ constraint: 'required', reason: '上游永久失败，这一步已无从做起' }],
      dependsOn: ['w-2', 'w-3'],
      assigneeRef: 'r-1',
    };
    const mutations: readonly [keyof WorkItemView, WorkItemView][] = [
      ['id', { ...base, id: 'w-other' }],
      ['parentId', { ...base, parentId: 'w-2' }],
      ['title', { ...base, title: '改了' }],
      ['detail', { ...base, detail: '改了' }],
      ['status', { ...base, status: 'done' }],
      ['scope', { ...base, scope: 'workspace' }],
      ['assignee', { ...base, assignee: 'job' }],
      ['blocked', { ...base, blocked: { kind: 'awaiting-approval', ref: 'req-1' } }],
      ['waivers', { ...base, waivers: [{ constraint: 'open-children', reason: '整条线作废' }] }],
      ['dependsOn', { ...base, dependsOn: ['w-2', 'w-9'] }],
      /*
       * **一次改派必须被看见**（协议次版本 23）。`assignee` 那一栏在改派前后完全相同
       * （两位成员共用同一个派发键 `topos.team.member`），因此漏比这一栏的后果**不是
       * "少一个字段"，是整帧不发**——界面上那一项永远挂在前一个人名下。
       * `dependsOn` 在这里翻过一次一模一样的车。
       */
      ['assigneeRef', { ...base, assigneeRef: 'r-2' }],
    ];

    for (const [field, mutated] of mutations) {
      const delta = diffWorkItemViews([base], [mutated]);
      // 换标识不是"改了一项"，是删一项加一项——这条同样必须被看见。
      const seen =
        field === 'id'
          ? [...(delta.added ?? []), ...(delta.removed ?? [])].length
          : (delta.changed ?? []).length;
      expect([field, seen]).toEqual([field, field === 'id' ? 2 : 1]);
    }
    // 换一个 ref 也算变化：受阻原因里的标识正是自动恢复的依据，磨掉它等于让恢复失效。
    expect(
      diffWorkItemViews([base], [{ ...base, blocked: { kind: 'awaiting-user', ref: 'req-2' } }])
        .changed,
    ).toHaveLength(1);
    // 清空受阻原因同样是变化——留着一条过期的"卡住了"比没有更糟。
    expect(diffWorkItemViews([base], [withoutBlocked]).changed).toHaveLength(1);
    /*
     * **把身份改没了同样是变化**：从"派给某人"改回一支没有实例身份的执行者
     * （作业、自己），界面上那一行必须离开那个人的名下。少了这一句，一个"只在
     * 两边都有值时才比"的实现照样全绿。
     */
    const withoutRef = Object.fromEntries(
      Object.entries(base).filter(([key]) => key !== 'assigneeRef'),
    ) as WorkItemView;
    expect(diffWorkItemViews([base], [withoutRef]).changed).toHaveLength(1);
    // 覆盖面自检：视图上多出一个字段而这张表没跟着补，这里立刻红。
    expect(mutations.map(([field]) => field).sort()).toEqual(Object.keys(base).sort());
  });

  it('什么都没变时是一个可判定的空增量，producer 据此干脆不发帧', () => {
    const delta = diffWorkItemViews(tree, tree);

    expect(isEmptyWorkDelta(delta)).toBe(true);
    expect(Object.keys(delta)).toEqual(['type']);
  });

  it('但"清空成一棵空树"不是空增量——它是一次必须发出去的基线', () => {
    expect(isEmptyWorkDelta(workSnapshotEvent([]))).toBe(false);
  });
});

describe('删除是显式的墓碑，不是"不再提起"', () => {
  it('消失的项落在 removed 里，且只带标识——整份视图对方手里已经有了', () => {
    const delta = diffWorkItemViews([item(), item({ id: 'w-2' })], [item()]);

    expect(delta.removed).toEqual(['w-2']);
    expect(Object.hasOwn(delta, 'changed')).toBe(false);
  });

  it('没被提起 ≠ 被删除：只含一项变更的帧不会动到其它项', () => {
    const before = [item(), item({ id: 'w-2' }), item({ id: 'w-3' })];

    const after = replay([workDeltaEvent({ changed: [item({ status: 'done' })] })], before);

    expect(after.map((one) => one.id)).toEqual(['w-1', 'w-2', 'w-3']);
    expect(after.map((one) => one.status)).toEqual(['done', 'pending', 'pending']);
  });
});

describe('基线：消费者第一次连上时怎么拿到全量', () => {
  it('基线是同一个事件的退化形态（reset 的增量），不是第三种帧', () => {
    const snapshot = workSnapshotEvent([item(), item({ id: 'w-2' })]);

    expect(snapshot.type).toBe('work.delta');
    expect(snapshot.reset).toBe(true);
    expect(snapshot.added).toHaveLength(2);
  });

  it('基线上不写 removed——它替换全部内容，"删掉谁"在那里没有意义', () => {
    expect(Object.hasOwn(workSnapshotEvent([item()]), 'removed')).toBe(false);
  });

  it('基线先清空再应用：中途接上来的消费者手里那份脏状态不会残留', () => {
    const stale = [item({ id: 'w-old', title: '上一次运行留下的' })];

    const rebuilt = replay([workSnapshotEvent([item({ id: 'w-1' })])], stale);

    expect(rebuilt.map((one) => one.id)).toEqual(['w-1']);
  });

  it('顺序就是首次出现的顺序——协议不带序号字段，保序由帧的 seq 负责', () => {
    const rebuilt = replay([
      workSnapshotEvent([item({ id: 'w-1' })]),
      workDeltaEvent({ added: [item({ id: 'w-2' })] }),
      workDeltaEvent({ added: [item({ id: 'w-3' })] }),
      workDeltaEvent({ changed: [item({ id: 'w-2', status: 'done' })] }),
    ]);

    expect(rebuilt.map((one) => one.id)).toEqual(['w-1', 'w-2', 'w-3']);
  });
});

describe('落在既有的 seq / resume 机制里，不自建一套', () => {
  it('增量事件自己不带任何序号、版本或游标字段', () => {
    const event = workDeltaEvent({
      added: [item()],
      changed: [item({ id: 'w-2' })],
      removed: ['x'],
    });

    const keys: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        for (const [key, nested] of Object.entries(value)) {
          keys.push(key);
          walk(nested);
        }
      }
      if (Array.isArray(value)) {
        value.forEach(walk);
      }
    };
    walk(event);

    // 自建一套序号 = 两套语义要对齐，而它们迟早在断线重连那一刻分岔。
    expect(
      keys.filter((key) => /seq|rev|version|epoch|cursor|since|generation/i.test(key)),
    ).toEqual([]);
  });

  it('错过中间一帧：resume 补回的就是那几帧增量，按序应用后与服务端逐项相同', () => {
    const journal = createServerJournal({ runId: 'run-1', now: () => 1 });
    const server = [item({ id: 'w-1' }), item({ id: 'w-2' })];
    const first = journal.event(workSnapshotEvent(server));
    // 消费者只收到了第一帧，后两帧在断线期间发出。
    journal.event(workDeltaEvent({ changed: [item({ id: 'w-1', status: 'in_progress' })] }));
    journal.event(workDeltaEvent({ added: [item({ id: 'w-3' })] }));

    const missed = journal.resume(first.seq);

    expect(missed.ok).toBe(true);
    const deltas = (missed.ok ? missed.frames : []).map((frame) =>
      frame.kind === 'event' ? (frame.event as WorkDeltaEvent) : workDeltaEvent({}),
    );
    const rebuilt = replay([first.event as WorkDeltaEvent, ...deltas]);
    expect(rebuilt.map((one) => `${one.id}:${one.status}`)).toEqual([
      'w-1:in_progress',
      'w-2:pending',
      'w-3:pending',
    ]);
  });

  it('补不回来（gap）时重发一份基线即可对齐，不需要第二套补偿机制', () => {
    const journal = createServerJournal({ runId: 'run-1', now: () => 1, retain: 1 });
    journal.event(workSnapshotEvent([item({ id: 'w-1' })]));
    journal.event(workDeltaEvent({ added: [item({ id: 'w-2' })] }));

    const stale = journal.resume(0);

    expect(stale).toEqual({ ok: false, reason: 'gap', earliestSeq: 2 });
    // 服务端的答复就是一帧普通的 work.delta——只是 reset 置位。
    const rebuilt = replay([
      journal.event(workSnapshotEvent([item({ id: 'w-2' })])).event as WorkDeltaEvent,
    ]);
    expect(rebuilt.map((one) => one.id)).toEqual(['w-2']);
  });
});

describe('新增与变更分开登记，于是失步是可检出的', () => {
  it('变更一个从未见过的项 = 手里这份已经过期，判失步而不是静默补上', () => {
    const applied = applyWorkDelta(
      [item({ id: 'w-1' })],
      workDeltaEvent({
        changed: [item({ id: 'w-404', status: 'done' })],
      }),
    );

    expect(applied).toEqual({ ok: false, reason: 'unknown-item', id: 'w-404' });
  });

  it('新增一个已经在手里的项，同样是失步', () => {
    const applied = applyWorkDelta(
      [item({ id: 'w-1' })],
      workDeltaEvent({ added: [item({ id: 'w-1' })] }),
    );

    expect(applied).toEqual({ ok: false, reason: 'duplicate-item', id: 'w-1' });
  });

  it('删除一个不认识的标识同样报失步——悄悄忽略会让两端的差异永远查不出来', () => {
    const applied = applyWorkDelta([item({ id: 'w-1' })], workDeltaEvent({ removed: ['w-404'] }));

    expect(applied).toEqual({ ok: false, reason: 'unknown-item', id: 'w-404' });
  });

  it('基线不受失步判定约束：它本来就是用来从任意脏状态恢复的', () => {
    const applied = applyWorkDelta([item({ id: 'w-1' })], workSnapshotEvent([item({ id: 'w-1' })]));

    expect(applied.ok).toBe(true);
  });
});

describe('焦点帧', () => {
  it('焦点只报一个标识，不重复整份工作项——那一项对方手里已经有了', () => {
    const event = workFocusEvent('w-3');

    expect(eventOf(encodeFrame(frameOf(event)))).toEqual({ type: 'work.focus', id: 'w-3' });
    expect(Object.keys(event).sort()).toEqual(['id', 'type']);
    expect(isAgentEventType('work.focus')).toBe(true);
  });

  it('"没有焦点"只有一种表达：不带标识。"被清除"与"从未有过"是同一个状态', () => {
    const cleared = workFocusEvent();

    // 两种写法各造一个值，消费者就得挑一个去比——而"该跟哪个比"这个问题没有正确答案。
    // 因此连"键在但值为空"都不行：断言到字节，`null` 与显式的 undefined 一起被挡住。
    expect(Object.hasOwn(cleared, 'id')).toBe(false);
    expect(encodeFrame(frameOf(cleared))).toBe(
      line({ ...head, kind: 'event', event: { type: 'work.focus' } }),
    );
    expect(eventOf(encodeFrame(frameOf(cleared)))).toEqual({ type: 'work.focus' });
  });

  it('焦点与结构分开：移动焦点不产生任何结构增量', () => {
    const tree = [item({ id: 'w-1' }), item({ id: 'w-2' })];

    // 焦点从 w-1 挪到 w-2，树一个字节没动——捆在一起就得为此发一帧空增量。
    expect(isEmptyWorkDelta(diffWorkItemViews(tree, tree))).toBe(true);
    expect(workFocusEvent('w-2')).toEqual({ type: 'work.focus', id: 'w-2' });
  });
});

describe('属次版本增补 · 老端安全降级', () => {
  it('老端把增量帧当未知类型接住，载荷原样保留、转发回去逐字节一致', () => {
    const payload = {
      type: 'work.delta',
      changed: [item({ status: 'done' })],
    };
    const escaped = unknownAgentEvent('work.delta', payload);

    expect(isUnknownAgentEvent(escaped)).toBe(true);
    expect(encodeFrame({ ...head, kind: 'event', event: escaped })).toBe(
      line({ ...head, kind: 'event', event: payload }),
    );
  });

  it('焦点帧同样经逃生舱原样转发', () => {
    const payload = { type: 'work.focus', id: 'w-3' };

    expect(
      encodeFrame({ ...head, kind: 'event', event: unknownAgentEvent('work.focus', payload) }),
    ).toBe(line({ ...head, kind: 'event', event: payload }));
  });

  it('增补没给解码器加任何新的必填校验：字段残缺的两个新帧照收不误', () => {
    const wires = [
      line({ ...head, kind: 'event', event: { type: 'work.delta' } }),
      line({ ...head, kind: 'event', event: { type: 'work.focus' } }),
      // 连"变更里塞了本端不认识的字段"也不该拒——未知字段一律忽略。
      line({
        ...head,
        kind: 'event',
        event: { type: 'work.delta', changed: [{ id: 'w-1', hunch: true }] },
      }),
    ];

    expect(wires.map((wire) => decodeServerFrame(wire).ok)).toEqual([true, true, true]);
  });
});
