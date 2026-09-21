/**
 * 行末那个「打开位置」是**图标按钮**。
 *
 * 一行五格里有四格是数据，第五格若摆一句文字按钮，它会和文件名争同一档视觉权重
 * ——一屏五十行就是五十个多余的锚点（`rules/ux-design-principles.md` §1.1）。
 *
 * **图标不能只剩一个图形**：读屏用户听不见形状，不认识这个图标的人也猜不出它做什么。
 * 所以这里钉的是结构与无障碍属性——有图形、有读得出来的名字、名字不占屏幕上的一行字。
 * 不钉那句话具体怎么写（那是文案，改了不该让用例红）。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LibraryPane } from '@/features/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

afterEach(() => {
  cleanup();
});

const ROWS: readonly LibraryRow[] = [
  {
    id: 'r1',
    name: '季度复盘.md',
    kind: 'document',
    status: 'available',
    bytes: 512,
    createdAt: 3,
    mediaType: 'text/markdown',
    sessionId: 's1',
    workspaceId: 'w1',
  },
];

describe('我的文件：行末的「打开位置」', () => {
  it('是一个图标按钮：有图形，但不在行里占一行文字', () => {
    render(<LibraryPane items={ROWS} onReveal={() => Promise.resolve()} />);
    const button = document.querySelector('[data-library-reveal="r1"]') as HTMLElement;

    expect(button.querySelector('svg')).not.toBeNull();
    expect(button.textContent).toBe('');
  });

  it('读屏能读出它是什么——图标自己说不出这件事', () => {
    render(<LibraryPane items={ROWS} onReveal={() => Promise.resolve()} />);
    const button = document.querySelector('[data-library-reveal="r1"]') as HTMLElement;

    /*
     * 名字必须挂在**可聚焦的那个元素**上：挂在里面的 `svg` 上，读屏走到按钮时
     * 仍然只听得到"按钮"。
     */
    expect((button.getAttribute('aria-label') ?? '').length).toBeGreaterThan(0);
    expect(button.getAttribute('aria-hidden')).toBeNull();
  });

  it('悬停时给一句提示——认不出这个图标的人靠它', async () => {
    render(<LibraryPane items={ROWS} onReveal={() => Promise.resolve()} />);
    const button = document.querySelector('[data-library-reveal="r1"]') as HTMLElement;

    fireEvent.mouseEnter(button);

    // 提示气泡由 antd 在浮层里渲染，判据是"它出现了"，不是它写着什么。
    await waitFor(() => {
      expect(document.querySelector('.ant-tooltip')).not.toBeNull();
    });
  });

  it('换成图标之后它仍然是那个入口：点下去照旧带着这一行的出处问宿主', async () => {
    const asked: Array<readonly [string, string | undefined]> = [];
    render(
      <LibraryPane
        items={ROWS}
        onReveal={(id, workspaceId) => {
          asked.push([id, workspaceId]);
          return Promise.resolve();
        }}
      />,
    );

    fireEvent.click(document.querySelector('[data-library-reveal="r1"]') as Element);

    await waitFor(() => {
      expect(asked).toEqual([['r1', 'w1']]);
    });
  });
});
