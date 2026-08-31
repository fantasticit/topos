import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { uiInlineText } from '@/ui-inline-text.js';

describe('插件行内文本端口', () => {
  it('沿用mention结构并支持更新与幂等释放', async () => {
    const container = document.createElement('span');
    let handle: ReturnType<typeof uiInlineText.mount> | undefined;
    await act(async () => {
      handle = uiInlineText.mount(container, { text: '@skill{alpha|Alpha}' });
    });
    expect(container.querySelector('[data-mention-id="alpha"]')).not.toBeNull();
    await act(async () => {
      handle?.update({ text: 'plain' });
    });
    expect(container.querySelector('[data-mention-id]')).toBeNull();
    await act(async () => {
      handle?.dispose();
      handle?.dispose();
    });
    expect(container.childElementCount).toBe(0);
  });
});
