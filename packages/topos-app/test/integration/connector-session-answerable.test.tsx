/**
 * **连接器会话的待答请求，桌面端也必须答得了。**
 *
 * 提问的主通道是原来的外部消息会话，这没错；错的是把桌面端这条**兜底**通道一起关掉。
 * 外部那条会断：收件端缺回复上下文时适配器直接抛 `waiting-user`，问题根本没送出去。
 * 此时问题既没送到对方、桌面端又不显示、更答不了，而 `awaitConnectorRun` 没有超时——
 * 这一轮永久挂在 `needs-input`。
 *
 * 两条通道同时开着不会让用户答两遍：`answerRequest` 只认第一次，连接器那一侧收到
 * 「这条回复对应的交互已结束」，运行结束时那条外部提问通知也会被撤掉。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { type PendingRequest } from '@/platform/host/contracts/pending-request.js';

afterEach(cleanup);

const question: PendingRequest = {
  id: 'q1',
  request: { type: 'input', prompt: '需要哪一年的财报？' },
};

it('连接器会话的待答请求在桌面端摆得出、答得了', () => {
  render(
    <App
      initial={{
        ...initialState(),
        workspaceId: 'w1',
        currentSessionId: 'connector-b1',
        route: 'transcript',
        sessions: [
          {
            sessionId: 'connector-b1',
            workspaceId: 'w1',
            phase: 'needs-input',
            pendingRequests: [question],
          },
        ],
      }}
    />,
  );

  expect(document.querySelector('[data-composer-answer="q1"]')).not.toBeNull();
});
