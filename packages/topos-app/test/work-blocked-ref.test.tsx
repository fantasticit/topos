/**
 * **「它在等谁」协议早就发过来了，投影这一步把它丢了。**
 *
 * `WorkBlockedView` 是 `kind` + `ref` 两个字段（`protocol/work.ts`），而
 * `publish.ts` 的 `blockedViewOf` 把 `awaiting-dependency` 拍平成
 * `{ kind, ref: workId }`——被等的那一项的标识**一直在线上**。
 *
 * `taskRowOf` 此前只取 `kind`。后果是：一条「等待依赖」的项在屏幕上只有一个
 * 「等待依赖」的标记，界面没有任何办法说出它卡在树上的哪一项身上——用户看着一条
 * 不动的任务，而唯一能让他判断"该去推哪一项"的那个标识，在投影这一步蒸发了。
 *
 * `kind` 与 `ref` 是**两个问题**：前者答"为什么停着"（等依赖 / 等审批 / 等配额），
 * 后者答"去看哪个东西"。因此这里补的是一个新字段，不是把 `kind` 改造成复合值。
 *
 * 见 `openspec/changes/topos-team-activity/design.md` D3。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TaskListCard } from '@/TaskListCard.js';
import { applyFrame, emptyTranscript, type GuiRow } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

function rowsOf(items: readonly Record<string, unknown>[]): readonly GuiRow[] {
  const frame = {
    v: 1,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: { type: 'work.delta', added: items },
  } as never as ServerFrame;
  return applyFrame(emptyTranscript(), frame).rows;
}

describe('受阻的项带着「在等谁」进投影', () => {
  it('等依赖时，被等的那一项的标识落进行里', () => {
    const rows = rowsOf([
      {
        id: 'w2',
        title: '写第二稿',
        status: 'blocked',
        scope: 'session',
        assignee: 'self',
        blocked: { kind: 'awaiting-dependency', ref: 'w1' },
      },
    ]);

    expect(rows[0]?.blockedKind).toBe('awaiting-dependency');
    // 判据是它等的是**别的那一项**，不是自己：拿 `item.id` 顶替也能让上面那条绿。
    expect(rows[0]?.blockedRef).toBe('w1');
  });

  /**
   * `ref` 对四档受阻**一视同仁**（`publish.ts` 的 `blockedViewOf` 四条分支各自
   * 给一个可定位的标识）。只认 `awaiting-dependency` 一档，等审批 / 等回复的项
   * 就又回到"停着，但说不出等的是哪一件"——那正是这次要修的毛病本身。
   */
  it('等回复、等审批的项同样带着自己的标识，不是只有依赖那一档', () => {
    const rows = rowsOf([
      {
        id: 'w1',
        title: '等你点头',
        status: 'blocked',
        scope: 'session',
        assignee: 'self',
        blocked: { kind: 'awaiting-user', ref: 'req-9' },
      },
      {
        id: 'w2',
        title: '等审批',
        status: 'blocked',
        scope: 'session',
        assignee: 'self',
        blocked: { kind: 'awaiting-approval', ref: 'apr-3' },
      },
    ]);

    expect(rows.map((row) => row.blockedRef)).toEqual(['req-9', 'apr-3']);
  });

  /**
   * **缺席与空串是两件事**（`GuiRow.reason` 上那条纪律同源）。上游没说的时候
   * 不写这个键，界面才判得出"这一项没有可定位的对象"，而不是拿到一个假的空标识
   * 去反查一条不存在的工作项。
   */
  it('上游没给标识时这个键不出现，也不伪造成空串', () => {
    const rows = rowsOf([
      {
        id: 'w1',
        title: '配额用光了',
        status: 'blocked',
        scope: 'session',
        assignee: 'self',
        blocked: { kind: 'awaiting-capacity' },
      },
    ]);

    expect(rows[0]?.blockedKind).toBe('awaiting-capacity');
    expect(Object.hasOwn(rows[0] ?? {}, 'blockedRef')).toBe(false);
  });
});

/**
 * **接线**：字段落进行里还只是账面上的，界面拿不到就等于没有。
 *
 * 这里挂的是一个 `data-*` 锚点、不是一段正文——被等那一项的标识是**内部标识**，
 * 直接印在卡上就是把 `w1` 这种东西甩给用户看（`rules/user-facing-copy.md`）。
 * 它的消费者是活动面板那条依赖连线（三期，D5），形状与 `data-dock-target`
 * 一致：界面据它反查另一行，人读到的仍是那一行自己的标题。
 */
describe('清单上说得出这一项在等哪一项', () => {
  it('受阻锚点带着被等那一项的标识', () => {
    render(
      <TaskListCard
        rows={rowsOf([
          {
            id: 'w1',
            title: '写第一稿',
            status: 'in_progress',
            scope: 'session',
            assignee: 'self',
          },
          {
            id: 'w2',
            title: '写第二稿',
            status: 'blocked',
            scope: 'session',
            assignee: 'self',
            blocked: { kind: 'awaiting-dependency', ref: 'w1' },
          },
        ])}
      />,
    );

    const blocked = document.querySelector('[data-task="task-w2"]');
    expect(blocked?.getAttribute('data-blocked')).toBe('awaiting-dependency');
    expect(blocked?.getAttribute('data-blocked-ref')).toBe('w1');
    // 没受阻的那一行不该凭空长出一个锚点。
    expect(document.querySelector('[data-task="task-w1"]')?.hasAttribute('data-blocked-ref')).toBe(
      false,
    );
  });
});
