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
 *  3. 内核不认识工作项帧（硬切 C4 起它们是插件命名空间下的扩展帧）：经 `$unknown`
 *     逃生舱原样转发，未知字段一律保留。
 *  4. 解码器不为它做任何必填校验。
 */
import { describe, expect, it } from 'vitest';

import { encodeFrame } from '@topos/core/protocol';

import { WORK_DELTA_EVENT } from '@/wire/events';
import { workDeltaEvent, workSnapshotEvent } from '@/wire/view';
import type { WorkDeltaEvent, WorkItemView } from '@/wire/view';
import { applyWorkDelta, diffWorkItemViews } from '@/wire/sync';

import { eventOf, frameOf, head, item, line } from './frames';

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

describe('内核不认识工作项帧 · 经逃生舱原样转发', () => {
  it('带依赖声明的增量帧转发回去逐字节一致', () => {
    const payload = workDeltaEvent({ changed: [item({ id: 't3', dependsOn: ['t1', 't2'] })] });

    expect(encodeFrame(frameOf(payload))).toBe(line({ ...head, kind: 'event', event: payload }));
  });

  it('收到不带依赖声明的帧时，解码器不替它补一个空列表', () => {
    const view = { id: 'w-1', title: 't', status: 'pending', scope: 'session', assignee: 'self' };
    const event = eventOf(
      line({ ...head, kind: 'event', event: { type: WORK_DELTA_EVENT, changed: [view] } }),
    );

    expect(event).toEqual({ type: WORK_DELTA_EVENT, changed: [view] });
  });

  it('解码器不做任何必填校验：畸形的依赖声明载荷一概照收', () => {
    const malformed = [['w-404'], [], 'nope', 42, [{ id: 'w-1' }]];

    const results = malformed.map((dependsOn) =>
      eventOf(
        line({
          ...head,
          kind: 'event',
          event: { type: WORK_DELTA_EVENT, changed: [{ id: 'w-1', dependsOn }] },
        }),
      ),
    );

    expect(results).toHaveLength(malformed.length);
  });
});
