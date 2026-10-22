/**
 * **认不出来的那一档必须说得出话。**
 *
 * 从前 `degraded` 这一档画的是一个裸 `<Empty />`——屏幕上一句「暂无数据」，而这四个字
 * 在这里是错的：资料是有的（下载按钮就挂在同一张面板的标题栏上），只是画不出来。用户
 * 读完它既不知道发生了什么，也不知道下一步该做什么，于是「打不开」与「不支持」在他眼里
 * 是同一件事。
 *
 * **判的是结构不是措辞**（`topos/no-presentation-assertion`）：这一档得说出「这是什么
 * 格式」与「下一步做什么」两段，措辞怎么改都不该让用例转红。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { TEXT_PREVIEW_BYTE_LIMIT } from '@topos/ui/shared/file-preview/model/file-preview-text.js';
import { FilePreviewBody } from '@topos/ui/shared/file-preview/ui/FilePreviewBody.js';

it('共享预览正文把音视频交给媒体播放器', async () => {
  const video = render(
    <FilePreviewBody
      item={{ mediaType: 'video/mp4', bytes: btoa('video'), name: 'demo.mp4' }}
      mode="video"
    />,
  );
  expect(video.container.querySelector('[data-preview-media="video"]')).not.toBeNull();
  video.unmount();
  const audio = render(
    <FilePreviewBody
      item={{ mediaType: 'audio/mpeg', bytes: btoa('audio'), name: 'voice.mp3' }}
      mode="audio"
    />,
  );
  expect(audio.container.querySelector('[data-preview-media="audio"]')).not.toBeNull();
  audio.unmount();
});

afterEach(cleanup);

function degraded(name: string, mediaType: string): Element | null {
  const view = render(
    <FilePreviewBody item={{ mediaType, bytes: btoa('PK'), name }} mode="degraded" />,
  );
  return view.container.querySelector('[data-preview-degraded="true"]');
}

it('认得出后缀时说出它是什么格式，并给出下一步', () => {
  const node = degraded('out/build.zip', 'application/zip');
  expect(node?.getAttribute('data-preview-unsupported-format')).toBe('zip');
  expect(node?.querySelector('[data-preview-next-step="true"]')).not.toBeNull();
});

it('连后缀都没有时不编一个格式出来，但下一步照样要有', () => {
  const node = degraded('out/payload', 'application/octet-stream');
  expect(node?.getAttribute('data-preview-unsupported-format')).toBeNull();
  expect(node?.querySelector('[data-preview-next-step="true"]')).not.toBeNull();
});

/*
 * **纯文本族三种非正常结局，屏幕上各是一句话。**
 *
 * 三者从前长得一模一样：一片空白。空文件被 `remarkDropEmptyCode` 把空围栏丢掉、
 * 非 UTF-8 解成一屏替换字符、超大文件把 webview 卡在那个逐字节的解码循环里——
 * 用户看到的都是「预览不支持」。判据落在这一档是哪一档，以及超限时说不说得出少了多少。
 */
function textual(bytes: string, mode: 'text' | 'markdown', name = 'out/run.txt'): Element | null {
  const view = render(
    <FilePreviewBody item={{ mediaType: 'text/plain', bytes, name }} mode={mode} />,
  );
  return view.container.querySelector('[data-preview-text-state]');
}

function base64Of(bytes: readonly number[]): string {
  return btoa(String.fromCharCode(...bytes));
}

it('空文件说得出自己是空的，不是一片什么都没有的白', () => {
  expect(textual('', 'text')?.getAttribute('data-preview-text-state')).toBe('empty');
  expect(
    textual(btoa(' \n\n'), 'markdown', 'out/notes.md')?.getAttribute('data-preview-text-state'),
  ).toBe('empty');
});

it('解不出来的编码明确降级，并给出下一步', () => {
  // GBK 的「中文」：在 UTF-8 里不是任何一个合法序列。
  const node = textual(base64Of([0xbd, 0xd6, 0xce, 0xc4]), 'text');
  expect(node?.getAttribute('data-preview-text-state')).toBe('undecodable');
  expect(node?.querySelector('[data-preview-next-step="true"]')).not.toBeNull();
});

it('超过上限只显示前一段，并说得出少了多少字节', () => {
  const huge = 'A'.repeat(4 * (TEXT_PREVIEW_BYTE_LIMIT + 8192));
  const node = textual(huge, 'text', 'out/run.log');
  expect(node?.getAttribute('data-preview-text-state')).toBe('ready');
  expect(Number(node?.getAttribute('data-preview-omitted-bytes'))).toBeGreaterThan(0);
  expect(node?.querySelector('[data-preview-truncated="true"]')).not.toBeNull();
});

it('正常文本不摆任何降级标记', () => {
  const node = textual(btoa('hello\n'), 'text');
  expect(node?.getAttribute('data-preview-text-state')).toBe('ready');
  expect(node?.getAttribute('data-preview-omitted-bytes')).toBeNull();
  expect(node?.querySelector('[data-preview-truncated="true"]')).toBeNull();
});

it('HTML短期预览地址接入隔离iframe且不再内嵌原文', () => {
  const view = render(
    <FilePreviewBody
      item={{
        mediaType: 'text/html',
        bytes: btoa('<script>document.body.dataset.ran="yes"</script>'),
        name: 'report.html',
        htmlPreviewUrl: 'http://127.0.0.1:4321/html-preview/token',
      }}
      mode="html"
    />,
  );
  const frame = view.container.querySelector('iframe');
  expect([
    frame?.getAttribute('src'),
    frame?.hasAttribute('srcdoc'),
    frame?.getAttribute('sandbox'),
  ]).toEqual(['http://127.0.0.1:4321/html-preview/token', false, 'allow-scripts']);
});
