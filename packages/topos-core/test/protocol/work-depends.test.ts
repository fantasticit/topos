/**
 * 增补十七 · 工作项视图带上依赖声明（`topos-team-activity` 一期）。
 *
 * `dependsOn` 是**声明**：按设计要等哪几项全部 `done`，建项时写下，此后不随状态变化。
 * 它与 `blocked`（`awaiting-dependency` + `ref`）是两句话——后者是"此刻卡在谁身上"，
 * 由前者与各前置的状态导出，前置全 `done` 时消失。两句话都得上线，因为一句消失了
 * 另一句仍然成立：一条已经开工的项照样应该说得出它当初依赖谁。
 *
 * 本文件钉住四件事，缺一条这次增补就不成立：
 *
 *  1. 视图带得动一组前置，且**顺序被保住**——声明顺序就是"此刻卡在谁"的取值顺序。
 *  2. **增量同步认得它**。这一条是本次增补里最容易漏、漏了又最难查的一处：
 *     `sameWorkItemView` 是逐字段比较，漏比一个字段的表现不是报错，而是
 *     "只有依赖变了的项被判成没变、帧根本不发"，界面从此停在旧的依赖上。
 *  3. 它属**次版本**增补：`WorkItemView` 上多一个可选字段，老端按"未知字段一律忽略"
 *     处置；连 `work.delta` 都不认识的更老的一端经 `$unknown` 逃生舱原样接住。
 *     **主版本一个字不动。**
 *  4. 解码器**没有因此多出任何一条必填校验**——加了，"次版本不同则接受"当场作废。
 */
import { describe, expect, it } from 'vitest';

import { decodeServerFrame, encodeFrame } from '@/protocol/codec';
import { unknownAgentEvent } from '@/protocol/events';
import type { EventFrame } from '@/protocol/frames';
import { workDeltaEvent, workSnapshotEvent } from '@/protocol/work';
import type { WorkDeltaEvent, WorkItemView } from '@/protocol/work';
import { applyWorkDelta, diffWorkItemViews } from '@/protocol/work-sync';
import { PROTOCOL_MAJOR_VERSION, PROTOCOL_MINOR_VERSION, versionFields } from '@/protocol/version';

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

const frameOf = (event: WorkDeltaEvent): EventFrame => ({ ...head, kind: 'event', event });

describe('依赖声明上线 · 一条项说得出它按设计要等谁', () => {
  it('视图带得动一组前置，往返之后逐字段相等', () => {
    const event = workDeltaEvent({
      added: [item({ id: 't3', title: '合稿', dependsOn: ['t1', 't2'] })],
    });

    expect(eventOf(encodeFrame(frameOf(event)))).toEqual(event);
  });

  it('前置是列表而不是单个值——一项等两个前置是常态，合成一个就得丢掉一个', () => {
    const view = item({ id: 't3', dependsOn: ['t1', 't2', 't7'] });

    expect(view.dependsOn).toEqual(['t1', 't2', 't7']);
  });

  it('顺序原样上线：声明顺序就是"此刻卡在谁"的取值顺序，重排会换一个人', () => {
    const event = workDeltaEvent({ added: [item({ id: 't3', dependsOn: ['t2', 't1'] })] });

    const decoded = eventOf(encodeFrame(frameOf(event))) as WorkDeltaEvent;

    expect(decoded.added?.[0]?.dependsOn).toEqual(['t2', 't1']);
  });

  it('声明与"此刻卡在谁"是两个字段，不是一个：前置全完成、受阻解除，声明照样留着', () => {
    // 这正是两句话都必须上线的理由。运行时那边 `coherenceProblem` 禁止非 `blocked` 项
    // 携带受阻原因，于是只有 `blocked` 的线上形状根本表达不出"它当初依赖谁"。
    const blocked = item({
      id: 't3',
      status: 'blocked',
      dependsOn: ['t1', 't2'],
      blocked: { kind: 'awaiting-dependency', ref: 't1' },
    });
    const released = item({ id: 't3', status: 'in_progress', dependsOn: ['t1', 't2'] });

    const delta = diffWorkItemViews([blocked], [released]);

    expect(delta.changed?.[0]?.blocked).toBeUndefined();
    expect(delta.changed?.[0]?.dependsOn).toEqual(['t1', 't2']);
  });

  it('声明不随状态变化：那一项一路推到 done，每一帧都还带着它', () => {
    // 与豁免重发同一条理由：断线续传后才接上来的消费者只看得到后面的帧，
    // 不带就再也说不出这一项当初等过谁——线上没有第二条通道能补回它。
    const before = item({ id: 't3', status: 'in_progress', dependsOn: ['t1', 't2'] });
    const after = item({ id: 't3', status: 'done', dependsOn: ['t1', 't2'] });

    expect(diffWorkItemViews([before], [after]).changed?.[0]).toEqual(after);
  });
});

describe('增量同步认得它 · 漏比这一个字段，界面就永远收不到依赖的变更', () => {
  const base = item({ id: 't3', status: 'pending', detail: '细节' });

  it('只有依赖变了、别的一个字节都没动，那一项照样出现在增量帧里', () => {
    const delta = diffWorkItemViews([base], [{ ...base, dependsOn: ['t1'] }]);

    expect(delta.changed).toHaveLength(1);
    expect(delta.changed?.[0]?.dependsOn).toEqual(['t1']);
  });

  it('从有到无同样是一次变化——留着一份过期的依赖比没有更糟', () => {
    const declared = { ...base, dependsOn: ['t1'] };

    expect(diffWorkItemViews([declared], [base]).changed).toHaveLength(1);
  });

  it('追加一个前置算变化，去掉一个同样算', () => {
    const one = { ...base, dependsOn: ['t1'] };
    const two = { ...base, dependsOn: ['t1', 't2'] };

    expect(diffWorkItemViews([one], [two]).changed).toHaveLength(1);
    expect(diffWorkItemViews([two], [one]).changed).toHaveLength(1);
  });

  it('换掉其中一个前置算变化——长度一样但等的人变了', () => {
    const before = { ...base, dependsOn: ['t1', 't2'] };
    const after = { ...base, dependsOn: ['t1', 't9'] };

    expect(diffWorkItemViews([before], [after]).changed).toHaveLength(1);
  });

  it('只换了顺序也算变化：同一份集合换个顺序，"此刻卡在谁"就换了一个人', () => {
    const before = { ...base, dependsOn: ['t1', 't2'] };
    const after = { ...base, dependsOn: ['t2', 't1'] };

    expect(diffWorkItemViews([before], [after]).changed).toHaveLength(1);
  });

  it('按元素比而不是按引用比：内容相同的另一个数组不是变化', () => {
    // 投影每一步都重新组装视图对象，同一份依赖每次都是一个新数组。按引用比的结果是
    // 每一步都为没变的项发一帧假增量——增量同步存在的全部意义当场蒸发。
    const before = { ...base, dependsOn: ['t1', 't2'] };
    const after = { ...base, dependsOn: ['t1', 't2'].map((id) => `${id}`) };

    expect(diffWorkItemViews([before], [after]).changed ?? []).toEqual([]);
  });

  it('"空列表"与"没写"是同一个状态，不是一次变化', () => {
    // 与 `waivers` 同一条理由，依据是形态而不是偏好：列表有自然的空形态，
    // 两端一个写 `[]` 一个不写，说的是同一句话——"这一项不依赖谁"。
    const empty: WorkItemView = { ...base, dependsOn: [] };

    expect(diffWorkItemViews([base], [empty]).changed ?? []).toEqual([]);
    expect(diffWorkItemViews([empty], [base]).changed ?? []).toEqual([]);
  });

  it('依赖只落在声明过的那几项上，一棵树里其余的项一个字节都不多付', () => {
    const tree = Array.from({ length: 50 }, (_, index) => item({ id: `w-${index}` }));
    const next = tree.map((one) => (one.id === 'w-7' ? { ...one, dependsOn: ['w-1'] } : one));

    const wire = encodeFrame(frameOf(workSnapshotEvent(next)));

    expect(diffWorkItemViews(tree, next).changed).toHaveLength(1);
    expect(wire.split('dependsOn').length - 1).toBe(1);
  });

  it('diff 与 apply 仍然互为参照：把这一帧并回去，两端逐项相同', () => {
    const before = [item({ id: 't1' }), item({ id: 't3', dependsOn: ['t1'] })];
    const after = [item({ id: 't1', status: 'done' }), item({ id: 't3', dependsOn: ['t1', 't2'] })];

    const applied = applyWorkDelta(before, diffWorkItemViews(before, after));

    expect(applied).toEqual({ ok: true, items: after });
  });
});

describe('属次版本增补 · 主版本一个字不动，老端安全降级', () => {
  it('抬的是次版本，主版本纹丝不动', () => {
    // 次版本号的写死点全包只有 `increments.test.ts` 一处，这里不制造第二处；
    // 但主版本必须在本次增补里被钉住：加字段一旦动了它，所有老端当场被拒。
    expect(PROTOCOL_MAJOR_VERSION).toBe(2);
    expect(versionFields()).toEqual(
      PROTOCOL_MINOR_VERSION === 0 ? { v: 2 } : { v: 2, vMinor: PROTOCOL_MINOR_VERSION },
    );
  });

  it('认识 work.delta 但不认识依赖声明的老端：帧照收，未知字段忽略而已', () => {
    const wire = line({
      ...head,
      kind: 'event',
      event: {
        type: 'work.delta',
        changed: [
          {
            id: 't3',
            title: '合稿',
            status: 'pending',
            scope: 'session',
            assignee: 'self',
            dependsOn: ['t1', 't2'],
          },
        ],
      },
    });

    expect(decodeServerFrame(wire).ok).toBe(true);
  });

  it('连 work.delta 都不认识的更老的一端：经逃生舱接住，转发回去逐字节一致', () => {
    const payload = {
      type: 'work.delta',
      changed: [item({ id: 't3', dependsOn: ['t1', 't2'] })],
    };

    expect(
      encodeFrame({ ...head, kind: 'event', event: unknownAgentEvent('work.delta', payload) }),
    ).toBe(line({ ...head, kind: 'event', event: payload }));
  });

  it('新端收到不带依赖的老帧时，解码器不替它补一个空列表', () => {
    const view = { id: 'w-1', title: 't', status: 'pending', scope: 'session', assignee: 'self' };
    const event = eventOf(
      line({ ...head, kind: 'event', event: { type: 'work.delta', changed: [view] } }),
    );

    // 补齐会破坏"已知事件对象原样转发"这条更根本的性质，也会让"不依赖谁"
    // 与"发送侧根本不发这个字段"在下游变得不可分。
    expect(event).toEqual({ type: 'work.delta', changed: [view] });
  });

  it('增补没有给解码器加任何新的必填校验：畸形的依赖载荷一概照收', () => {
    const malformed = [
      // 指向一个不存在的项——悬空标识由运行时的不变量校验拒，解码器不替它把关。
      ['w-404'],
      // 根本不是列表、甚至不是字符串数组：这些都不构成拒收整条帧的理由。
      [],
      'nope',
      42,
      [{ id: 'w-1' }],
    ];

    const results = malformed.map(
      (dependsOn) =>
        decodeServerFrame(
          line({
            ...head,
            kind: 'event',
            event: { type: 'work.delta', changed: [{ id: 'w-1', dependsOn }] },
          }),
        ).ok,
    );

    expect(results).toEqual([true, true, true, true, true]);
  });
});
