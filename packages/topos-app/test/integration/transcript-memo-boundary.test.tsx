/**
 * **转录只为自己的变化重画。**
 *
 * 界面状态挂在根组件一个 reducer 上，任何一条会话的任何一帧都让整棵树重渲。转录从前
 * 没有一道 `memo`：后台任务每吐一个字，当前会话的整份转录就重算一遍（十来遍对全部行的
 * 遍历），历史里每一张过程卡（antd 的标签、按钮、头像）也跟着重画。
 *
 * 这里钉两件事：别的会话来帧时，当前转录一次都不重算；当前会话来一个 delta 时，
 * 历史里的过程卡一张都不重画。判据数的是函数与组件被调了几次。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { ServerFrame } from '@topos/core/protocol';

import { createFakeHost } from '../fake-host.js';

const counts = vi.hoisted(() => ({ surface: 0, processCards: 0, pane: 0 }));

/*
 * 截断提示是转录外壳的直接子组件，没有自己的 `memo`：它渲染了几次，就是外壳渲染了几次。
 * 只数派生函数区分不出外壳那道 `memo` 在不在（派生另有一层记忆）。
 */
vi.mock('@/shared/ui/FileTruncationNotice.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shared/ui/FileTruncationNotice.js')>();
  return {
    ...actual,
    FileTruncationNotice: (props: Parameters<typeof actual.FileTruncationNotice>[0]) => {
      counts.pane += 1;
      return actual.FileTruncationNotice(props);
    },
  };
});

vi.mock('@/features/conversation/model/transcript/transcript-model.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/features/conversation/model/transcript/transcript-model.js')
    >();
  return {
    ...actual,
    surfaceRows: (...args: Parameters<typeof actual.surfaceRows>) => {
      counts.surface += 1;
      return actual.surfaceRows(...args);
    },
  };
});

vi.mock('@/features/conversation/ui/transcript/ProcessCard.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/conversation/ui/transcript/ProcessCard.js')>();
  return {
    ...actual,
    ProcessCard: (props: Parameters<typeof actual.ProcessCard>[0]) => {
      counts.processCards += 1;
      return actual.ProcessCard(props);
    },
  };
});

const { App } = await import('@/app/App.js');
const { TranscriptPane } = await import('@/features/conversation/ui/transcript/AppTranscript.js');
const { applyFrame, emptyTranscript } =
  await import('@/features/conversation/model/transcript/transcript-model.js');

afterEach(cleanup);

function frame(seq: number, event: Record<string, unknown>, runId = 'r1') {
  return { v: 2, runId, seq, ts: seq, kind: 'event', event } as unknown as ServerFrame;
}

const HISTORY = [
  frame(1, { type: 'notice', level: 'info', code: 'topos.replay.user', message: '查一下' }),
  frame(2, { type: 'tool.started', callId: 'c1', kind: 'read', name: 'Read' }),
  frame(3, { type: 'tool.finished', callId: 'c1', kind: 'read', name: 'Read', ok: true }),
  frame(4, { type: 'message.delta', channel: 'answer', text: '查到了。', messageId: 'm1' }),
  frame(5, { type: 'message.end', channel: 'answer', messageId: 'm1' }),
  frame(6, { type: 'notice', level: 'info', code: 'topos.replay.user', message: '再说说' }, 'r2'),
];

it('别的会话来帧时，当前转录一次都不重算', async () => {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return [
        { sessionId: 's1', workspaceId: 'main', phase: 'running', createdAt: 2 },
        { sessionId: 's9', workspaceId: 'main', phase: 'running', createdAt: 1 },
      ];
    }
    return original(method, params);
  };
  render(<App bridge={host} />);
  const row = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-session="s1"]');
    expect(found).not.toBeNull();
    return found!;
  });
  fireEvent.click(row);
  for (const each of HISTORY) {
    act(() => {
      host.emit({ type: 'frame', sessionId: 's1', frame: each } as never);
    });
  }
  await waitFor(() => expect(document.querySelector('[data-role="assistant"]')).not.toBeNull());
  counts.surface = 0;
  counts.pane = 0;
  for (let seq = 1; seq <= 5; seq += 1) {
    act(() => {
      host.emit({
        type: 'frame',
        sessionId: 's9',
        frame: frame(
          seq,
          { type: 'message.delta', channel: 'answer', text: 'x', messageId: 'b' },
          'bg',
        ),
      } as never);
    });
  }
  expect(counts.surface).toBe(0);
  expect(counts.pane).toBe(0);
});

it('当前会话来一个 delta，历史里的过程卡不重画', () => {
  let state = HISTORY.reduce(applyFrame, emptyTranscript());
  const session = {
    sessionId: 's1',
    workspaceId: 'w',
    phase: 'running' as const,
    pendingRequests: [],
  };
  const view = render(<TranscriptPane transcript={state} session={session} />);
  counts.processCards = 0;
  for (let seq = 7; seq <= 10; seq += 1) {
    state = applyFrame(
      state,
      frame(seq, { type: 'message.delta', channel: 'answer', text: '好', messageId: 'm2' }, 'r2'),
    );
    view.rerender(<TranscriptPane transcript={state} session={session} />);
  }
  expect(counts.processCards).toBe(0);
});
