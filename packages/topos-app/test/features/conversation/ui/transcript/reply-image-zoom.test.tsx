import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

/*
 * 守的不变量（U06）：回复正文里的图片是可聚焦的按钮，点击 / Enter 打开放大层，同一轮的
 * 多张图在放大层里可切换；Esc 关闭后焦点回到打开它的那张图；加载失败的图不可点。
 */
afterEach(cleanup);

const IMAGE_A = 'http://127.0.0.1:4173/duration.png';
const IMAGE_B = 'http://127.0.0.1:4173/layout.png';

function rows(): GuiRow[] {
  return [
    { id: 'u1', kind: 'text', role: 'user', text: '对比一下', seq: 1, frozen: true },
    {
      id: 'a1',
      kind: 'text',
      role: 'assistant',
      text: `构建耗时如下：\n\n![耗时图](${IMAGE_A})\n\n另一张：\n\n![内存图](${IMAGE_B})`,
      seq: 2,
      frozen: true,
    },
  ];
}

function setup() {
  const list = rows();
  const view = render(
    <TranscriptPane
      transcript={{ rows: list, lastSeq: list.length, seen: new Set<string>() }}
      session={{ sessionId: 's1', workspaceId: 'w1', phase: 'idle', pendingRequests: [] }}
    />,
  );
  const images = () => [...view.container.querySelectorAll<HTMLImageElement>('img[data-md-image]')];
  const lightbox = () => document.querySelector<HTMLElement>('[data-image-lightbox]');
  return { view, images, lightbox };
}

it('点击正文图片打开放大层，同一轮多图可切换，Esc 关闭后焦点回原图', () => {
  const fixture = setup();
  const [first, second] = fixture.images();
  expect(first?.getAttribute('role')).toBe('button');
  expect(first?.tabIndex).toBe(0);
  expect(fixture.lightbox()).toBeNull();
  act(() => {
    second!.focus();
    fireEvent.click(second!);
  });
  const box = fixture.lightbox();
  expect(box).not.toBeNull();
  expect(box?.dataset.imageLightboxTotal).toBe('2');
  expect(box?.dataset.imageLightboxIndex).toBe('1');
  fireEvent.keyDown(box!, { key: 'ArrowRight' });
  expect(fixture.lightbox()?.dataset.imageLightboxIndex).toBe('0');
  act(() => {
    fireEvent.keyDown(fixture.lightbox()!, { key: 'Escape' });
  });
  expect(fixture.lightbox()?.getAttribute('aria-hidden')).toBe('true');
  expect(document.activeElement).toBe(second);
});

it('Enter 打开放大层；加载失败的图不再是按钮', () => {
  const fixture = setup();
  const [first, second] = fixture.images();
  act(() => {
    fireEvent.keyDown(first!, { key: 'Enter' });
  });
  expect(fixture.lightbox()?.dataset.imageLightboxIndex).toBe('0');
  act(() => {
    fireEvent.keyDown(fixture.lightbox()!, { key: 'Escape' });
  });
  act(() => {
    fireEvent.error(second!);
  });
  const failed = fixture.images()[1];
  expect(failed?.getAttribute('role')).toBeNull();
  expect(failed?.hasAttribute('tabindex')).toBe(false);
});
