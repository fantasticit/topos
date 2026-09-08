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
import { createFakeHost } from '../fake-host.js';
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

/** 让 React 把信封与随后的重渲染都吐出来。 */
async function settle(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

/** 一台把当前会话报成"正在跑"的假宿主——本轮还在跑时发送，那句话进的是队列。 */
function queueHost() {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'session.list') {
      return [{ sessionId: 's1', workspaceId: 'main', phase: 'running' }];
    }
    return original(method, params);
  };
  return host;
}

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

it('模型那一侧长内容不算——只抬帧序号不会把人拽到底部', () => {
  const one = said(emptyTranscript(), 1, '先看看空态');
  const view = render(
    <App
      initial={{ ...initialState(), route: 'transcript', currentSessionId: 's1', workspaceId: 'w' }}
      transcript={one}
    />,
  );
  const first = probe();

  // 一帧纯助手内容：`lastSeq` 变了，用户那一侧一个字都没说。
  const withAssistant = applyFrame(one, {
    v: 1,
    runId: 'r1',
    seq: 2,
    ts: 2,
    kind: 'event',
    event: { type: 'message.delta', text: '正在读取…', channel: 'answer' },
  } as never);
  view.rerender(
    <App
      initial={{ ...initialState(), route: 'transcript', currentSessionId: 's1', workspaceId: 'w' }}
      transcript={withAssistant}
    />,
  );
  expect(probe()).toBe(first);
});

it('本轮还在跑时发送——那句话进队列，信号照样变', async () => {
  const host = queueHost();
  render(
    <App
      bridge={host}
      initial={{ ...initialState(), currentSessionId: 's1', route: 'transcript' }}
    />,
  );
  await settle();
  const before = probe();

  host.emit({ type: 'queue', sessionId: 's1', items: [{ id: 'q1', text: '再补一句', at: 1 }] });
  await settle();
  const queued = probe();
  expect(queued).not.toBe(before);

  host.emit({
    type: 'queue',
    sessionId: 's1',
    items: [
      { id: 'q1', text: '再补一句', at: 1 },
      { id: 'q2', text: '还有一句', at: 2 },
    ],
  });
  await settle();
  expect(probe()).not.toBe(queued);
});
