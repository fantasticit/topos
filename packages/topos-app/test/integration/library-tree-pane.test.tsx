/**
 * **资料库那张表是棵树：目录先收起来，点开才往下走。**
 *
 * 折树本身由 `library-tree.test.ts` 钉（纯函数）。这里钉的是**接上去了没有**——
 * 那正是这个仓库反复吃亏的地方：函数写好了、用例全绿、页面上一点没变。
 *
 * 三条判据：顶层只剩目录名、目录行摆得出展开箭头、点开之后子项才出现。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { LibraryPane } from '@/features/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

afterEach(cleanup);

function file(name: string, bytes = 10): LibraryRow {
  return {
    id: `id:${name}`,
    name,
    kind: 'code',
    status: 'ok',
    bytes,
    createdAt: 1_700_000_000_000,
    mediaType: 'text/plain',
    sessionId: 's1',
  } as LibraryRow;
}

const ITEMS: readonly LibraryRow[] = [
  file('kanban/src/hooks/useLocalStorage.test.ts'),
  file('kanban/package.json'),
  file('report.md'),
];

function names(): string[] {
  return [...document.querySelectorAll('[data-library-row-name]')].map(
    (node) => node.getAttribute('data-library-row-name') ?? '',
  );
}

describe('资料库按目录折叠', () => {
  it('顶层只摆目录名与顶层文件，不摊开整条路径', () => {
    render(<LibraryPane items={ITEMS} />);

    // 折起来时看得到 `kanban` 这个目录与顶层那份文件，看不到里面的东西。
    expect(names()).toContain('kanban');
    expect(names()).toContain('report.md');
    expect(names()).not.toContain('package.json');
    // 整条路径一个字都不该出现在顶层。
    expect(names().some((one) => one.includes('/'))).toBe(false);
  });

  it('点开目录才看得见里面的东西', async () => {
    const user = userEvent.setup();
    const view = render(<LibraryPane items={ITEMS} />);

    const toggle = view.container
      .querySelector('[data-library-row-name="kanban"]')
      ?.closest('tr')
      ?.querySelector('.ant-table-row-expand-icon');
    expect(toggle).not.toBeNull();
    await user.click(toggle as Element);

    await waitFor(() => {
      expect(names()).toContain('package.json');
    });
    // 再往下一层仍然收着：一次只展开一层。
    expect(names()).not.toContain('useLocalStorage.test.ts');
  });

  /** 目录那一行的大小是底下的总和——一眼看出哪个目录占地方。 */
  it('目录行显示聚合大小', () => {
    render(<LibraryPane items={[file('d/a.ts', 1024), file('d/b.ts', 1024)]} />);
    const dir = document.querySelector('[data-library-row-name="d"]');

    expect(dir?.closest('tr')?.textContent).toContain('2.0 KB');
  });

  it('长名称截断后悬停仍能读到完整名称', async () => {
    const user = userEvent.setup();
    const longName = '帮我分析为什么大模型公司没有专门模型以及相关产品路线.docx';
    render(<LibraryPane items={[file(longName)]} />);

    const name = document.querySelector(`[data-library-row-name="${longName}"]`);
    expect(name).not.toBeNull();
    const text = name?.querySelector('[tabindex="0"]');
    expect(text).not.toBeNull();
    await user.hover(text as Element);

    expect(await screen.findByRole('tooltip', { name: longName })).toBeTruthy();
  });
});
