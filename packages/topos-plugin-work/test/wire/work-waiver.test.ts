/**
 * 增补十 · 工作项视图带上豁免标记（`topos-work-tree` tasks §9.10）。
 *
 * 豁免是**一次解除硬约束的具名决定**，不是一次字段更新——这正是 `waive` 单独成一种
 * 操作、而不是给 `update` 加一个补丁字段的理由。四条纪律里（封闭枚举、理由必填、
 * 不改写原字段、必须对用户可见），前三条落在运行时，**最后一条只能落在协议上**：
 * 只落盘不呈现等于没留痕。
 *
 * 因此本文件要同时钉住四件事，缺一条这次增补就不成立：
 *
 *  1. 视图带得动豁免，且**增量同步认得它**——只豁免了一条约束、别的什么都没变时，
 *     那一项必须出现在增量帧里。看不见的留痕与没有留痕在界面上是同一回事。
 *  2. 记录**逐条完整重发**：豁免挂上去之后，该项此后每一帧变更都把它带着。
 *     理由与 `tool.finished` 重复携带 `kind` / `name` 一字不差——断线续传后才接上来的
 *     消费者只看得到后面的帧，缺了它这一行就再也显示不出"这里有过一次豁免"。
 *  3. 内核不认识工作项帧（硬切 C4 起它们是插件命名空间下的扩展帧）：经 `$unknown`
 *     逃生舱原样转发，未知字段一律保留。
 *  4. 解码器不为它做任何必填校验。
 */
import { describe, expect, it } from 'vitest';

import { encodeFrame } from '@core/protocol/codec';

import { WORK_DELTA_EVENT } from '@/wire/events';
import { WORK_VIEW_WAIVED_CONSTRAINTS, workDeltaEvent, workSnapshotEvent } from '@/wire/view';
import type { WorkItemView, WorkWaiverView } from '@/wire/view';
import { diffWorkItemViews } from '@/wire/sync';

import { eventOf, frameOf, head, item, line } from './frames';

const waived = (
  constraint: WorkWaiverView['constraint'],
  reason: string,
): readonly WorkWaiverView[] => [{ constraint, reason }];

describe('豁免上线 · 只落盘不呈现等于没留痕', () => {
  it('视图带得动豁免，且往返之后逐字段相等', () => {
    const event = workDeltaEvent({
      changed: [item({ status: 'done', waivers: waived('open-children', '这条线整体作废') })],
    });

    expect(eventOf(encodeFrame(frameOf(event)))).toEqual(event);
  });

  it('一项身上可以有不止一条豁免：两次豁免是两条记录，不是一条被覆盖', () => {
    // 这与运行时的"只增不改"是同一条：跳过一个必经子项、再跳过整层未了结的子项，
    // 是两次各自有理由的决定；合成一条就等于把其中一次的理由丢了。
    const waivers: readonly WorkWaiverView[] = [
      { constraint: 'required', reason: '上游永久失败，这一步已无从做起' },
      { constraint: 'open-children', reason: '整条线作废，剩下的子项不再推进' },
    ];

    const event = workDeltaEvent({ changed: [item({ status: 'cancelled', waivers })] });

    expect(eventOf(encodeFrame(frameOf(event)))).toEqual(event);
  });

  it('一条豁免只有两个字段：解除的是哪条约束，以及为什么', () => {
    const [only] = waived('required', '产品确认这一步不再必要');

    // 时间戳不上线：整个 `WorkItemView` 一个时间字段都没有，单给豁免配一个，
    // "这一项什么时候被改的"就只剩半份答案；先后关系本就写在事件流的顺序里。
    expect(Object.keys(only ?? {}).sort()).toEqual(['constraint', 'reason']);
  });

  it('可豁免的约束是封闭枚举，且与运行时那份逐字相同', () => {
    // 封闭性是这条机制的护栏之一（另外三条：理由必填、不改写原字段、对用户可见）。
    // 它与 `ArtifactView.kind` 那种不透明字符串的处置不同：产物分类归产物模块所有、
    // 会随部署长出新值，而这三条取值是**裁决出来的**——多一条就是又一次裁决，
    // 理应再走一次协议增补（`awaiting-dependency` 走的正是这条：次版本 17），
    // 而不是让线上悄悄多出一种没人认识的豁免。
    expect([...WORK_VIEW_WAIVED_CONSTRAINTS]).toEqual([
      'required',
      'open-children',
      'awaiting-dependency',
    ]);
  });
});

describe('增量同步认得它', () => {
  const base = item({ id: 'w-9', status: 'blocked', detail: '细节' });

  it('只豁免了一条约束、别的什么都没变，那一项照样出现在增量帧里', () => {
    const delta = diffWorkItemViews([base], [{ ...base, waivers: waived('required', '不必要了') }]);

    expect(delta.changed).toHaveLength(1);
    expect(delta.changed?.[0]?.waivers).toEqual(waived('required', '不必要了'));
  });

  it('换了理由算变化——理由正是这条记录的全部内容，磨掉它留下的是一条空留痕', () => {
    const before = { ...base, waivers: waived('required', '上游永久失败') };
    const after = { ...base, waivers: waived('required', '产品确认不再必要') };

    expect(diffWorkItemViews([before], [after]).changed).toHaveLength(1);
  });

  it('换了被豁免的约束算变化——两条约束的呈现位置根本不同', () => {
    const before = { ...base, waivers: waived('required', '同一句理由') };
    const after = { ...base, waivers: waived('open-children', '同一句理由') };

    expect(diffWorkItemViews([before], [after]).changed).toHaveLength(1);
  });

  it('又追加了一条豁免算变化，撤回一条同样算', () => {
    const one = { ...base, waivers: waived('required', 'a') };
    const two: WorkItemView = {
      ...base,
      waivers: [
        { constraint: 'required', reason: 'a' },
        { constraint: 'open-children', reason: 'b' },
      ],
    };

    expect(diffWorkItemViews([one], [two]).changed).toHaveLength(1);
    expect(diffWorkItemViews([two], [one]).changed).toHaveLength(1);
  });

  it('从没有豁免到有一条，是一次必须被看见的变化', () => {
    expect(
      diffWorkItemViews([base], [{ ...base, waivers: waived('open-children', '作废') }]).changed,
    ).toHaveLength(1);
  });

  it('"空列表"与"没写"是同一个状态，不是一次变化——否则每步都发一帧空内容的假增量', () => {
    // 这与 `blocked` 的处置不是一回事：对象没有"空对象"这种自然的空形态，
    // 而列表有。两端一个写 `[]` 一个不写，说的是同一句话："这里没有豁免过"。
    const empty: WorkItemView = { ...base, waivers: [] };

    expect(diffWorkItemViews([base], [empty]).changed ?? []).toEqual([]);
    expect(diffWorkItemViews([empty], [base]).changed ?? []).toEqual([]);
  });

  it('豁免之后该项每一帧变更都把记录带着——中途接入的消费者只看得到后面的帧', () => {
    // 与 `tool.finished` 重复携带 `kind` / `name` 一字不差。代价是这段人写的自由文本
    // 随该项的每次推进重发一遍（增量的粒度是项，不是字段）；不带的代价是续传之后
    // "这里有过一次豁免"永远不再出现，而线上根本没有第二条通道能补回它。
    const waivers = waived('open-children', '整条线作废');
    const afterWaive = { ...base, status: 'blocked' as const, waivers };
    const advanced = { ...afterWaive, status: 'done' as const };

    const delta = diffWorkItemViews([afterWaive], [advanced]);

    expect(delta.changed?.[0]).toEqual(advanced);
    expect(delta.changed?.[0]?.waivers).toEqual(waivers);
  });

  it('豁免只落在被豁免的那几项上，一棵树里其余的项一个字节都不多付', () => {
    const tree = Array.from({ length: 50 }, (_, index) => item({ id: `w-${index}` }));
    const next = tree.map((one) =>
      one.id === 'w-7' ? { ...one, waivers: waived('required', '上游永久失败') } : one,
    );

    const wire = encodeFrame(frameOf(workSnapshotEvent(next)));

    expect(diffWorkItemViews(tree, next).changed).toHaveLength(1);
    // 整棵树的基线里，"waivers" 只出现一次——它不是每项都要付的固定开销。
    expect(wire.split('waivers').length - 1).toBe(1);
  });
});

describe('内核不认识工作项帧 · 经逃生舱原样转发', () => {
  it('带豁免的增量帧转发回去逐字节一致', () => {
    const payload = workDeltaEvent({
      changed: [item({ status: 'done', waivers: waived('required', '不必要了') })],
    });

    expect(encodeFrame(frameOf(payload))).toBe(line({ ...head, kind: 'event', event: payload }));
  });

  it('收到不带豁免的帧时，解码器不替它补一个空列表', () => {
    const view = { id: 'w-1', title: 't', status: 'done', scope: 'session', assignee: 'self' };
    const event = eventOf(
      line({ ...head, kind: 'event', event: { type: WORK_DELTA_EVENT, changed: [view] } }),
    );

    expect(event).toEqual({ type: WORK_DELTA_EVENT, changed: [view] });
  });

  it('解码器不做任何必填校验：畸形的豁免载荷一概照收', () => {
    const malformed = [['w-404'], [], 'nope', 42, [{ id: 'w-1' }]];

    const results = malformed.map((waivers) =>
      eventOf(
        line({
          ...head,
          kind: 'event',
          event: { type: WORK_DELTA_EVENT, changed: [{ id: 'w-1', waivers }] },
        }),
      ),
    );

    expect(results).toHaveLength(malformed.length);
  });
});
