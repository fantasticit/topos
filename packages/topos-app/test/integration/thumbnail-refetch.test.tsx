/**
 * **一张缩略图取一次，不随每一帧重取。**
 *
 * ## 根因
 *
 * 取缩略图的口子（`handleThumbnail`）从前是组合根每次渲染现造的箭头函数，经上下文
 * 交给每一格图片，而那一格的取件效应把它列在依赖里。根组件每收一帧就渲染一次，于是
 * **任何一条会话的每一帧**都让每一格已经出现过的图退回骨架、再发一次 缩略图请求
 * ——宿主缩不出来时还要去拉原件。往返比帧间隔慢时，流式期间图片会一直停在骨架上。
 *
 * ## 判据
 *
 * 在真实装配的整个 `App` 上数 缩略图请求 的调用次数：图出来之后再来几帧
 * 别的输出，次数不涨。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { createFakeHost, FAKE_FILE_METHODS } from '../fake-host.js';
import { publishedFileWireEvent } from '@/../test/fixtures/file-frames';

afterEach(cleanup);

function frame(seq: number, event: Record<string, unknown>) {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event };
}

it('图出来之后，后续每一帧都不再重取缩略图', async () => {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return [{ sessionId: 's1', workspaceId: 'main', phase: 'running' }];
    }
    if (method === 'plugin.call' && params?.method === FAKE_FILE_METHODS.thumbnail) {
      return { state: 'ready', mediaType: 'image/png', bytes: 'AAAA' };
    }
    return original(method, params);
  };
  render(<App bridge={host} />);
  await waitFor(() => expect(document.querySelector('[data-session="s1"]')).not.toBeNull());
  const emit = (seq: number, event: Record<string, unknown>) =>
    act(() => {
      host.emit({ type: 'frame', sessionId: 's1', frame: frame(seq, event) } as never);
    });
  emit(1, { type: 'notice', level: 'info', code: 'topos.replay.user', message: '画一张图' });
  emit(
    2,
    publishedFileWireEvent({
      id: 'img-1',
      name: 'chart.png',
      kind: 'image',
      mediaType: 'image/png',
      bytes: 2048,
      digest: 'sha256-img-1',
      createdAt: 1,
      labels: [],
      origin: { runId: 'r1' },
      locator: 'blob://img-1',
    }),
  );
  await waitFor(() =>
    expect(
      document.querySelector('[data-image-tile="img-1"]')?.getAttribute('data-image-tile-state'),
    ).toBe('ready'),
  );
  const thumbnails = () =>
    host.calls.filter(
      (call) =>
        call.method === 'plugin.call' && call.params?.method === FAKE_FILE_METHODS.thumbnail,
    ).length;
  const before = thumbnails();
  for (let seq = 3; seq <= 8; seq += 1) {
    emit(seq, { type: 'message.delta', channel: 'answer', text: '这是', messageId: 'm1' });
  }
  expect(thumbnails()).toBe(before);
  expect(
    document.querySelector('[data-image-tile="img-1"]')?.getAttribute('data-image-tile-state'),
  ).toBe('ready');
});
