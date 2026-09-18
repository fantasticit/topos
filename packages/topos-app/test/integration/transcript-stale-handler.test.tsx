/**
 * **转录不动时，点下去用的也是最新那一份处理器。**
 *
 * 转录是 `memo` 过的。上游的「打开文件」处理器闭包里捕获着预览列此刻的状态（网页那一格
 * 开到第几次），网页预览推进来时处理器换了、而转录的其余入参一格都没变。转录要是因此
 * 不重渲、手里留着旧处理器，点开文件时就会按旧状态去关网页那一格——关不掉，文件预览
 * 被压在后面，用户点了等于没点（独立审查实测复现过这一幕）。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

it('网页预览推来之后再点开文件，网页那一格让位', async () => {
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
  const host = createFakeHost();
  render(
    <App
      bridge={host}
      initial={{ ...initialState(), route: 'transcript', currentSessionId: 's1', workspaceId: 'w' }}
      transcript={transcript}
      onRetrieve={vi.fn(async () => ({ mediaType: 'text/plain', bytes: btoa('const a = 1;') }))}
    />,
  );
  const card = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-inline-file="a1"]');
    expect(found).not.toBeNull();
    return found!;
  });
  act(() => {
    host.emit({ type: 'preview', sessionId: 's1', url: 'http://127.0.0.1:5173/' } as never);
  });
  await waitFor(() => expect(document.querySelector('[data-page-preview]')).not.toBeNull());
  act(() => {
    card.querySelector<HTMLElement>('[data-inline-file-zoom]')!.click();
  });
  await waitFor(() => expect(document.querySelectorAll('[data-preview-overlay]')).toHaveLength(1));
  expect(document.querySelector('[data-page-preview]')).toBeNull();
});
