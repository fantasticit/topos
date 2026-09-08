/**
 * **接线机检**：`ConversationWorkspace` 有没有真的把「用户最近一次把话交出去」交给
 * `ScrollToLatest`。
 *
 * 滚动本身 jsdom 测不了（没有布局，`scrollHeight` 恒为 0），但**接线测得了**——
 * 这两件事此前被混成了一件，于是把那一行删掉全量也不红。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';

vi.mock('@/features/conversation/ui/transcript/ScrollToLatest.js', () => ({
  ScrollToLatest: (props: { readonly jumpKey?: string | undefined }) => (
    <div data-scroll-probe={props.jumpKey ?? ''} />
  ),
}));

afterEach(cleanup);

/** 用户那一行来自回放帧：`REPLAY_USER` 是转录里唯一会带上 `role: 'user'` 的来源。 */
function said(state: TranscriptState, seq: number, text: string): TranscriptState {
  return applyFrame(state, {
    v: 1,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: { type: 'notice', code: 'topos.replay.user', level: 'info', message: text },
  } as never);
}

const probe = () =>
  document.querySelector('[data-scroll-probe]')?.getAttribute('data-scroll-probe');

it('用户最近一次把话交出去，这件事被交给了滚动那一层', () => {
  const one = said(emptyTranscript(), 1, '先看看空态');
  const view = render(
    <App
      initial={{ ...initialState(), route: 'transcript', currentSessionId: 's1', workspaceId: 'w' }}
      transcript={one}
    />,
  );
  const first = probe();
  expect(first).not.toBe('');

  view.rerender(
    <App
      initial={{ ...initialState(), route: 'transcript', currentSessionId: 's1', workspaceId: 'w' }}
      transcript={said(one, 2, '再补一句')}
    />,
  );
  expect(probe()).not.toBe(first);
});
