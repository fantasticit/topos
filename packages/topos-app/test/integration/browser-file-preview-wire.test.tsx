/** 固定浏览器与文件预览各守一份状态；从转录打开文件只切换正文，不销毁浏览地址。 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { createFakeHost } from '../fake-host.js';
import { publishedFileFrame } from '@/../test/fixtures/file-frames';

afterEach(cleanup);

it('网页推来后打开文件会切到文件预览，并保留浏览器地址', async () => {
  const transcript = applyFrame(emptyTranscript(), {
    v: 2,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: publishedFileFrame({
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
    }),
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
  expect(
    document.querySelector('[data-inspector-tab="file-preview"]')?.getAttribute('aria-selected'),
  ).toBe('true');
  expect(
    document.querySelector('[data-inspector-tab="browser"]')?.getAttribute('aria-selected'),
  ).toBe('false');
  const browser = document.querySelector<HTMLElement>('[data-page-preview]');
  expect(browser?.closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(true);
  expect(browser?.querySelector<HTMLInputElement>('[aria-label="网页地址"]')?.value).toBe(
    'http://127.0.0.1:5173/',
  );
});
