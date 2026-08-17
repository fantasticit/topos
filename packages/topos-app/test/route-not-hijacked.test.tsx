/**
 * **模型在说话，不代表用户想看它说话。**
 *
 * `liveDispatch` 收到帧时会 `dispatch({type:'select-session'})`，而 `reduceApp` 的
 * `select-session` 强制 `route: 'transcript'`。流式输出期间 delta 每秒几十条，
 * 于是用户点进资料库 / 连接器 / 工作流，下一帧就把他弹回对话页——那三个页面
 * 在模型说话期间**事实上不可达**。
 *
 * 「没有选中会话时，来帧就跟过去」是对的（那是首次连上）；「已经选中了还跟」
 * 只剩副作用。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';

import { createFakeHost } from './fake-host.js';

afterEach(cleanup);

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

function frame(sessionId: string, seq: number) {
  return {
    type: 'frame' as const,
    sessionId,
    frame: {
      v: 1,
      runId: 'r1',
      seq,
      ts: seq,
      kind: 'event',
      event: { type: 'message.delta', channel: 'answer', text: '在写…' },
    },
  };
}

describe('用户正在别的页面上', () => {
  it('当前会话来了新帧，不许把他弹回对话页', async () => {
    const host = createFakeHost();
    render(
      <App
        bridge={host}
        initial={{
          ...initialState(),
          currentSessionId: 's1',
          route: 'library',
        }}
      />,
    );
    await waitUntil(() => document.querySelector('[data-view]') !== null);

    host.emit?.(frame('s1', 1));
    host.emit?.(frame('s1', 2));
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 30);
    });

    expect(document.querySelector('[data-view="transcript"]')).toBeNull();
  });

  it('还没选中任何会话时照旧跟过去——首次连上要落到对话里', async () => {
    const host = createFakeHost();
    render(<App bridge={host} initial={{ ...initialState(), currentSessionId: null }} />);
    await waitUntil(() => document.querySelector('[data-view]') !== null);

    host.emit?.(frame('s9', 1));

    await waitUntil(
      () => document.querySelector('[data-session-id]')?.getAttribute('data-session-id') === 's9',
    );
    expect(document.querySelector('[data-session-id]')?.getAttribute('data-session-id')).toBe('s9');
  });
});
