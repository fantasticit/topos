import { describe, expect, it } from 'vitest';
import type { ServerFrame } from '@topos/core/protocol';
import { applyFrame, emptyTranscript } from '@/transcript-model.js';
import { visibleIdentityRows } from '@/ui-row-surface.js';
import { appUiExtensions } from '@/ui-extensions.js';

const frame = (seq: number, event: unknown) =>
  ({ v: 1, runId: 'r', seq, ts: seq, kind: 'event', event }) as ServerFrame;

describe('执行者插件替换通用任务占位', () => {
  it('团队成员独立插件接管成员事件，公开活动和标签不暴露领域payload约定', () => {
    const state = applyFrame(
      emptyTranscript(),
      frame(1, {
        type: 'member.started',
        member: 'review',
        expert: 'reviewer',
        workItemId: 'a',
        task: 'Task',
      }),
    );
    expect(state.rows[0]).toMatchObject({
      kind: 'extension',
      extensionOwner: '@topos/plugin-team',
      activity: { kind: 'member', agent: 'reviewer' },
      references: [{ namespace: 'workTitle', key: 'a', label: 'Task' }],
    });
  });
  it('工作项与执行记录均保留，仅展示有renderer的高优先级身份', () => {
    let state = applyFrame(
      emptyTranscript(),
      frame(1, {
        type: 'work.delta',
        added: [{ id: 'a', title: 'Task', status: 'pending', assignee: 'topos.subagent' }],
      }),
    );
    state = applyFrame(
      state,
      frame(2, { type: 'subagent.started', id: 'a', expert: 'researcher', task: 'Task' }),
    );
    expect(state.rows).toHaveLength(2);
    expect(state.rows.every((row) => row.kind === 'extension')).toBe(true);
    const visible = visibleIdentityRows(
      state.rows,
      (row) =>
        row.extensionKey !== undefined &&
        appUiExtensions.keyed('transcript.row', row.extensionKey) !== undefined,
    );
    expect(visible).toHaveLength(1);
    expect(visible[0]?.extensionOwner).toBe('@topos/plugin-subagent');
    const fallback = visibleIdentityRows(
      state.rows,
      (row) => row.extensionOwner !== '@topos/plugin-subagent',
    );
    expect(fallback[0]?.extensionOwner).toBe('@topos/plugin-work');
  });
});
