import { describe, expect, it } from 'vitest';

import type { TaskView } from '@topos/plugin-work/ui';
import { applyFrame, emptyTranscript } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

const workDeltaFrame = {
  v: 1,
  runId: 'r',
  seq: 1,
  ts: 1,
  kind: 'event',
  event: {
    type: 'work.delta',
    added: [
      {
        id: 't1',
        title: '注册插件',
        status: 'in_progress',
        scope: 'session',
        assignee: 'self',
      },
      {
        id: 't2',
        title: '写测试',
        status: 'pending',
        scope: 'session',
        assignee: 'self',
      },
    ],
  },
} as ServerFrame;

describe('work.focus 投影', () => {
  it('work.focus 标在对应 task 上，不另开 workflow 行', () => {
    let state = applyFrame(emptyTranscript(), workDeltaFrame);
    state = applyFrame(state, {
      v: 1,
      runId: 'r',
      seq: 2,
      ts: 2,
      kind: 'event',
      event: { type: 'work.focus', id: 't1' },
    } as ServerFrame);
    expect(state.rows.filter((row) => row.extensionOwner === '@topos/plugin-workflow')).toEqual([]);
    expect(
      (
        state.rows.find((row) => row.id === '@topos/plugin-work:task:t1')?.extensionData as
          TaskView | undefined
      )?.focused,
    ).toBe(true);
  });

  it('焦点挪到另一项时只留后一个', () => {
    let state = applyFrame(emptyTranscript(), workDeltaFrame);
    state = applyFrame(state, {
      v: 1,
      runId: 'r',
      seq: 2,
      ts: 2,
      kind: 'event',
      event: { type: 'work.focus', id: 't1' },
    } as ServerFrame);
    state = applyFrame(state, {
      v: 1,
      runId: 'r',
      seq: 3,
      ts: 3,
      kind: 'event',
      event: { type: 'work.focus', id: 't2' },
    } as ServerFrame);
    expect(state.rows.filter((row) => row.extensionOwner === '@topos/plugin-workflow')).toEqual([]);
    expect(
      (
        state.rows.find((row) => row.id === '@topos/plugin-work:task:t1')?.extensionData as
          TaskView | undefined
      )?.focused,
    ).not.toBe(true);
    expect(
      (
        state.rows.find((row) => row.id === '@topos/plugin-work:task:t2')?.extensionData as
          TaskView | undefined
      )?.focused,
    ).toBe(true);
  });

  it('id 为空则清掉所有 task 焦点', () => {
    let state = applyFrame(emptyTranscript(), workDeltaFrame);
    state = applyFrame(state, {
      v: 1,
      runId: 'r',
      seq: 2,
      ts: 2,
      kind: 'event',
      event: { type: 'work.focus', id: 't1' },
    } as ServerFrame);
    expect(
      (
        state.rows.find((row) => row.id === '@topos/plugin-work:task:t1')?.extensionData as
          TaskView | undefined
      )?.focused,
    ).toBe(true);
    state = applyFrame(state, {
      v: 1,
      runId: 'r',
      seq: 3,
      ts: 3,
      kind: 'event',
      event: { type: 'work.focus' },
    } as ServerFrame);
    expect(state.rows.filter((row) => row.extensionOwner === '@topos/plugin-workflow')).toEqual([]);
    expect(
      (
        state.rows.find((row) => row.id === '@topos/plugin-work:task:t1')?.extensionData as
          TaskView | undefined
      )?.focused,
    ).not.toBe(true);
    expect(
      (
        state.rows.find((row) => row.id === '@topos/plugin-work:task:t2')?.extensionData as
          TaskView | undefined
      )?.focused,
    ).not.toBe(true);
  });
});
