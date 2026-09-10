/**
 * **接线机检**：组合根有没有真的把「取一件产物的内容」交到转录那一层。
 *
 * 内嵌文件卡本身在 `inline-file-echo.test.tsx` 里逐条测过。这一条只回答另一个问题——
 * 那个口子从 `App` 一路传下去了没有。`rules/tdd-workflow.md` 的 Wire 一步守的正是这件事：
 * 组件写完、用例全绿、全仓零调用者的形态本仓真出现过。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

it('转录里的产物行拿到了取件口，因此画的是可展开的内嵌文件卡', async () => {
  const transcript = applyFrame(emptyTranscript(), {
    v: 1,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: {
      type: 'artifact.published',
      artifact: {
        id: 'a1',
        name: 'src/answer.ts',
        kind: 'code',
        mediaType: 'text/plain',
        bytes: 18,
        digest: 'sha256-a1',
        createdAt: 1,
        labels: [],
        origin: { runId: 'r1' },
        locator: 'blob://a1',
      },
    },
  } as never);
  const retrieve = vi.fn(async () =>
    Promise.resolve({ mediaType: 'text/plain', bytes: btoa('const answer = 42;') }),
  );

  render(
    <App
      bridge={createFakeHost()}
      initial={{ ...initialState(), route: 'transcript', currentSessionId: 's1', workspaceId: 'w' }}
      transcript={transcript}
      onRetrieve={retrieve}
    />,
  );

  await waitFor(() => {
    expect(document.querySelector('[data-inline-file="a1"]')).not.toBeNull();
  });
});
