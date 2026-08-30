import { act, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { uiMarkdown } from '@/ui-markdown.js';

describe('插件通用Markdown渲染端口', () => {
  it('保留真实链接交互并在释放后拒绝更新', async () => {
    const node = document.createElement('div');
    document.body.append(node);
    let handle: ReturnType<typeof uiMarkdown.mount>;
    await act(async () => {
      handle = uiMarkdown.mount(node, { text: '[Topos](https://localhost/docs)' });
    });
    await waitFor(() =>
      expect(node.querySelector('a[href="https://localhost/docs"]')).not.toBeNull(),
    );
    await act(async () => {
      handle.dispose();
    });
    expect(node.childElementCount).toBe(0);
    expect(() => handle.update({ text: 'after dispose' })).toThrow();
    node.remove();
  });
});
