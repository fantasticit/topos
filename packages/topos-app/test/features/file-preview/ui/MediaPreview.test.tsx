import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { MediaPreview } from '@topos/ui/shared/file-preview/ui/MediaPreview.js';

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:media-preview'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('视频用本地 Blob，默认暂停，卸载时停止并释放地址', async () => {
  const view = render(<MediaPreview mode="video" name="clip.mp4" bytes={btoa('video')} />);
  await waitFor(() => expect(view.container.querySelector('video')).not.toBeNull());
  expect(view.container.querySelector('video')?.getAttribute('src')).toBe('blob:media-preview');
  expect(view.container.querySelector('video')?.autoplay).toBe(false);
  expect((vi.mocked(URL.createObjectURL).mock.calls[0]?.[0] as Blob).type).toBe('video/mp4');
  view.unmount();
  expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:media-preview');
});

it('音频使用 audio 元素，按文件名补全 Blob 类型', async () => {
  const view = render(<MediaPreview mode="audio" name="voice.mp3" bytes={btoa('audio')} />);
  await waitFor(() => expect(view.container.querySelector('audio')).not.toBeNull());
  expect(view.container.querySelector('audio')?.autoplay).toBe(false);
  expect((vi.mocked(URL.createObjectURL).mock.calls[0]?.[0] as Blob).type).toBe('audio/mpeg');
  view.unmount();
});

it('媒体元数据加载完成后才显示音频播放控件', async () => {
  const view = render(<MediaPreview mode="audio" name="slow.mp3" bytes={btoa('audio')} />);
  const media = await waitFor(() => {
    const element = view.container.querySelector('audio');
    expect(element).not.toBeNull();
    return element;
  });
  expect(view.container.querySelector('[data-preview-media-state="loading"]')).not.toBeNull();
  expect(view.queryByRole('button', { name: '播放音频' })).toBeNull();
  act(() => media?.dispatchEvent(new Event('loadedmetadata')));
  await waitFor(() => expect(view.getByRole('button', { name: '播放音频' })).not.toBeNull());
});

it('旧播放器延迟报错不会覆盖新文件的状态', async () => {
  let rejectPlay!: (reason: Error) => void;
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(
    () =>
      new Promise<void>((_resolve, reject) => {
        rejectPlay = reject;
      }),
  );
  const view = render(<MediaPreview mode="audio" name="first.mp3" bytes={btoa('first')} />);
  const first = await waitFor(() => {
    const element = view.container.querySelector('audio');
    expect(element).not.toBeNull();
    return element;
  });
  act(() => first?.dispatchEvent(new Event('loadedmetadata')));
  fireEvent.click(await view.findByRole('button', { name: '播放音频' }));

  view.rerender(<MediaPreview mode="audio" name="second.mp3" bytes={btoa('second')} />);
  await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(2));
  const second = await waitFor(() => {
    const element = view.container.querySelector('audio');
    expect(element).not.toBe(first);
    return element;
  });
  await act(async () => {
    await Promise.resolve();
    second?.dispatchEvent(new Event('loadedmetadata'));
  });
  await waitFor(() =>
    expect(view.container.querySelector('[data-preview-media-state="ready"]')).not.toBeNull(),
  );
  await act(async () => rejectPlay(new Error('旧播放器已停止')));
  expect(view.container.querySelector('[data-preview-media-state="ready"]')).not.toBeNull();
});

it('空文件呈现明确状态且不创建媒体地址', () => {
  const view = render(<MediaPreview mode="audio" name="empty.mp3" bytes="" />);
  expect(view.container.querySelector('[data-preview-media-state="empty"]')).not.toBeNull();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it('短期媒体地址直接交给播放器，音频隐藏节点不进入键盘顺序', async () => {
  const view = render(
    <MediaPreview
      mode="audio"
      name="long.mp3"
      bytes=""
      src="http://127.0.0.1:1234/media-preview/token"
    />,
  );
  await waitFor(() => expect(view.container.querySelector('audio')).not.toBeNull());
  expect(view.container.querySelector('audio')?.getAttribute('src')).toBe(
    'http://127.0.0.1:1234/media-preview/token',
  );
  expect(view.container.querySelector('audio')?.tabIndex).toBe(-1);
  expect(view.container.querySelector('[aria-hidden="true"]')?.hasAttribute('inert')).toBe(true);
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  view.unmount();
});

it('切换媒体时先释放旧地址再建立新播放器', async () => {
  const view = render(<MediaPreview mode="audio" name="first.mp3" bytes={btoa('first')} />);
  await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledOnce());
  view.rerender(<MediaPreview mode="audio" name="second.mp3" bytes={btoa('second')} />);
  await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(2));
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:media-preview');
  view.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
});

it('媒体解码失败时给出下载后的处理路径', async () => {
  const view = render(<MediaPreview mode="video" name="broken.mp4" bytes={btoa('broken')} />);
  const media = await waitFor(() => {
    const element = view.container.querySelector('video');
    expect(element).not.toBeNull();
    return element;
  });
  act(() => media?.dispatchEvent(new Event('loadedmetadata')));
  await waitFor(() =>
    expect(view.container.querySelector('[data-preview-media-state="ready"]')).not.toBeNull(),
  );
  media?.dispatchEvent(new Event('error'));
  await waitFor(() =>
    expect(view.container.querySelector('[data-preview-media-state="failed"]')).not.toBeNull(),
  );
  expect(view.container.querySelector('[data-preview-next-step="true"]')).not.toBeNull();
  view.unmount();
});
