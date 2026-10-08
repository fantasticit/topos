/**
 * **界面手里那棵工作项树，与 `TranscriptState.rows` 并列的一份完整投影。**
 *
 * 为什么不能拿 `rows` 顶替：`transcript-work.ts` 的 `resetRows` 明写「没见过的项不建行」，
 * 理由记在那里（否则「新的对话里展示着别处没做完的任务」）。那条纪律对**转录**是对的
 * ——转录讲当时——但它让 `rows` 不是工作项树的全集：跨会话的工作区级项在基线帧里一条不
 * 少地到过界面，却一行都不建。
 *
 * 于是拿 `rows` 算「n/m 完成」会**分母缺项**，画依赖图会**悬空边**，而长运行与跨会话正是
 * 活动面板存在的全部理由（`openspec/changes/topos-team-activity/design.md` D5）。
 *
 * 这份用例守的是那条新通路本身：**收到的每一项都在，不受"这条会话见没见过"影响**。
 */
import { describe, expect, it } from 'vitest';

import { applyEnvelope, emptyLive, type LiveState } from '@/app/composition/live-state.js';
import type { ServerFrame } from '@topos/core/protocol';
import type { WorkItemView } from '@topos/plugin-work/wire';
import { WORK_DELTA_EVENT, WORK_FOCUS_EVENT } from '@topos/plugin-work/wire';

function itemOf(overrides: Partial<WorkItemView> & { readonly id: string }): WorkItemView {
  return {
    title: `任务 ${overrides.id}`,
    status: 'pending',
    scope: 'session',
    assignee: 'self',
    ...overrides,
  };
}

function frameOf(seq: number, event: object, runId = 'r1'): ServerFrame {
  return { v: 2, runId, seq, ts: seq, kind: 'event', event } as unknown as ServerFrame;
}

function feed(state: LiveState, sessionId: string, frames: readonly ServerFrame[]): LiveState {
  return frames.reduce(
    (acc, frame) => applyEnvelope(acc, { type: 'frame', sessionId, frame }),
    state,
  );
}

function treeOf(state: LiveState, sessionId: string): readonly WorkItemView[] {
  return state.workTrees[sessionId] ?? [];
}

/** 基线帧：`reset` 置位 + 一份全量。发布器每轮第一次碰工作项就发它。 */
function baseline(seq: number, items: readonly WorkItemView[], runId?: string): ServerFrame {
  return frameOf(seq, { type: WORK_DELTA_EVENT, reset: true, added: items }, runId);
}

describe('工作项树的完整投影', () => {
  /**
   * **这一条是整条通路的验收判据。**
   *
   * 基线帧里的项在这条会话里一行都没建过（`resetRows` 的第 2 条纪律），而它们照样
   * 要在树里——那正是「面板读工作项树而不是渲染流」这句话的全部内容。
   */
  it('从来没在这条会话里出现过行的项，仍在完整投影里', () => {
    const items = [
      itemOf({ id: 'w-1', scope: 'workspace', status: 'done' }),
      itemOf({ id: 'w-2', scope: 'workspace', status: 'in_progress' }),
      itemOf({ id: 'w-3', scope: 'workspace' }),
    ];
    const state = feed(emptyLive(), 's1', [baseline(1, items)]);

    // 转录那一半一个字都不动：没见过的项**仍然**不建行。
    expect(state.transcripts.s1?.rows.filter((row) => row.kind === 'task')).toEqual([]);
    // 而树上一项不少——分母是 3，不是 0。
    expect(treeOf(state, 's1').map((item) => item.id)).toEqual(['w-1', 'w-2', 'w-3']);
    expect(treeOf(state, 's1').filter((item) => item.status === 'done')).toHaveLength(1);
  });

  it('增量的三类各自落到树上：新增、变更、删除', () => {
    let state = feed(emptyLive(), 's1', [baseline(1, [itemOf({ id: 'w-1' })])]);
    state = feed(state, 's1', [
      frameOf(2, { type: WORK_DELTA_EVENT, added: [itemOf({ id: 'w-2' })] }),
      frameOf(3, {
        type: WORK_DELTA_EVENT,
        changed: [itemOf({ id: 'w-1', status: 'done' })],
      }),
    ]);

    expect(treeOf(state, 's1').map((item) => [item.id, item.status])).toEqual([
      ['w-1', 'done'],
      ['w-2', 'pending'],
    ]);

    state = feed(state, 's1', [frameOf(4, { type: WORK_DELTA_EVENT, removed: ['w-1'] })]);
    expect(treeOf(state, 's1').map((item) => item.id)).toEqual(['w-2']);
  });

  /**
   * **声明与"此刻卡在谁"两句话都要在树上。** 面板画依赖连线读的是前者，
   * 而它只活在 `dependsOn` 里——`blocked` 一解除就没了（协议次版本 17 的裁决）。
   */
  it('依赖声明与受阻标识原样进树，投影不挑字段', () => {
    const state = feed(emptyLive(), 's1', [
      baseline(1, [
        itemOf({ id: 'w-1' }),
        itemOf({
          id: 'w-2',
          status: 'blocked',
          dependsOn: ['w-1'],
          blocked: { kind: 'awaiting-dependency', ref: 'w-1' },
        }),
      ]),
    ]);

    const blocked = treeOf(state, 's1')[1];
    expect(blocked?.dependsOn).toEqual(['w-1']);
    expect(blocked?.blocked?.ref).toBe('w-1');
  });

  it('两条会话各有各的树，互不串味', () => {
    let state = feed(emptyLive(), 's1', [baseline(1, [itemOf({ id: 'a-1' })])]);
    state = feed(state, 's2', [baseline(1, [itemOf({ id: 'b-1' })], 'r2')]);

    expect(treeOf(state, 's1').map((item) => item.id)).toEqual(['a-1']);
    expect(treeOf(state, 's2').map((item) => item.id)).toEqual(['b-1']);
  });

  it('基线帧是对齐：不在新集合里的项从树上消失', () => {
    let state = feed(emptyLive(), 's1', [
      baseline(1, [itemOf({ id: 'w-1' }), itemOf({ id: 'w-2' })]),
    ]);
    state = feed(state, 's1', [baseline(2, [itemOf({ id: 'w-2' })])]);

    expect(treeOf(state, 's1').map((item) => item.id)).toEqual(['w-2']);
  });

  /**
   * **续传重发的那一帧不许把已经删掉的项拉回来。**
   *
   * 迟到帧与续传重发在这条链上是常态（`TranscriptState.seen` 存在的全部理由：
   * 「上一轮的迟到帧在下一轮中途到达」）。而增量是**相对**的：一帧 `added` 说的是
   * "在你手里那份上加一条"，它离开自己的位置就不再成立——树已经往前走过、那一项早被
   * 删掉时，同一帧再放一次就把一条不存在的项**凭空复活**，且没有任何一处会报错。
   *
   * 判据因此必须是"这一帧收过没有"，而不是"这一帧应用得上应用不上"：后者对这个形态
   * 恰恰是应用得上的。折叠走的是转录那同一道去重闸，一个字不另写。
   */
  it('已经删掉的项，不会被一帧迟到的旧增量复活', () => {
    const late = frameOf(2, { type: WORK_DELTA_EVENT, added: [itemOf({ id: 'w-2' })] });
    let state = feed(emptyLive(), 's1', [
      baseline(1, [itemOf({ id: 'w-1' })]),
      late,
      frameOf(3, { type: WORK_DELTA_EVENT, removed: ['w-2'] }),
    ]);
    expect(treeOf(state, 's1').map((item) => item.id)).toEqual(['w-1']);

    state = feed(state, 's1', [late]);

    expect(treeOf(state, 's1').map((item) => item.id)).toEqual(['w-1']);
  });

  /**
   * **失步了宁可停在旧的，不许清空。**
   *
   * 变更一个手里没有的项是"我这份已经过期"的证据。界面这一侧没有"要一份基线"的
   * 请求通道（工作项面上只有增量帧），能做的只有留住手里那份、等下一帧基线来对齐——
   * 而把树清掉等于把一屏真实的进度换成一屏空白，那比过期更糟。
   */
  it('收到一帧对不上的增量时，既有的树留着', () => {
    let state = feed(emptyLive(), 's1', [baseline(1, [itemOf({ id: 'w-1' })])]);
    state = feed(state, 's1', [
      frameOf(2, { type: WORK_DELTA_EVENT, changed: [itemOf({ id: 'w-404', status: 'done' })] }),
    ]);

    expect(treeOf(state, 's1').map((item) => item.id)).toEqual(['w-1']);
  });

  it('别的帧一律不碰这棵树', () => {
    let state = feed(emptyLive(), 's1', [baseline(1, [itemOf({ id: 'w-1' })])]);
    const before = treeOf(state, 's1');
    state = feed(state, 's1', [
      frameOf(2, { type: 'message.delta', channel: 'answer', text: '在写', messageId: 'm1' }),
      frameOf(3, { type: WORK_FOCUS_EVENT, id: 'w-1' }),
    ]);

    expect(treeOf(state, 's1')).toBe(before);
  });

  it('没收到过工作项帧的会话，树是空的而不是缺失', () => {
    const state = feed(emptyLive(), 's1', [
      frameOf(1, { type: 'message.delta', channel: 'answer', text: '在写', messageId: 'm1' }),
    ]);

    expect(treeOf(state, 's1')).toEqual([]);
  });
});
