/**
 * **翻到新一页，那一页的工作区与任务要是打开的。**
 *
 * 表格的默认展开只在挂载那一刻生效，界面靠一个随树形状变化的 `key` 逼它重挂。
 * 把那个 `key` 钉成常数时，纯函数那几条用例一条都不红——签名有实现、有用例、有导出，
 * 而它在页面上干的活没有任何一处守着。中间断掉的现象：翻到第二页只剩两行收起的分组，
 * 文件一个都看不见。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { LIBRARY_PAGE_SIZE, LibraryPane } from '@/features/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

afterEach(cleanup);

function file(name: string, workspaceId: string, sessionId: string): LibraryRow {
  return {
    id: `id:${name}`,
    name,
    kind: 'code',
    status: 'ok',
    bytes: 10,
    createdAt: 1_700_000_000_000,
    mediaType: 'text/plain',
    sessionId,
    workspaceId,
  } as LibraryRow;
}

/** 第一页装满一个工作区，第二页整批落在另一个工作区——翻页必然换一棵树。 */
const ITEMS: readonly LibraryRow[] = [
  ...Array.from({ length: LIBRARY_PAGE_SIZE }, (_, index) => file(`早期-${index}.ts`, 'w1', 's1')),
  ...Array.from({ length: 4 }, (_, index) => file(`后来-${index}.ts`, 'w2', 's2')),
];

const WORKSPACES = [
  { id: 'w1', name: '工作区一' },
  { id: 'w2', name: '工作区二' },
] as never;

const SESSIONS = [
  { sessionId: 's1', workspaceId: 'w1', preview: '任务一' },
  { sessionId: 's2', workspaceId: 'w2', preview: '任务二' },
];

function names(): string[] {
  return [...document.querySelectorAll('[data-library-row-name]')].map(
    (node) => node.getAttribute('data-library-row-name') ?? '',
  );
}

/** 全部同一个工作区、同一个任务、同一个目录——翻页只换目录里那批文件。 */
const SAME_TASK: readonly LibraryRow[] = [
  ...Array.from({ length: LIBRARY_PAGE_SIZE }, (_, index) =>
    file(`共用/早期-${index}.ts`, 'w1', 's1'),
  ),
  ...Array.from({ length: 4 }, (_, index) => file(`共用/后来-${index}.ts`, 'w1', 's1')),
];

async function expand(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  const toggle = document
    .querySelector(`[data-library-row-name="${name}"]`)
    ?.closest('tr')
    ?.querySelector('.ant-table-row-expand-icon');
  await user.click(toggle as Element);
}

describe('翻页之后新一页仍然是展开的', () => {
  it('第二页的文件直接看得见，不用再手点一遍分组', async () => {
    const user = userEvent.setup();
    render(<LibraryPane items={ITEMS} workspaces={WORKSPACES} sessions={SESSIONS} />);
    expect(names()).toContain('早期-0.ts');

    await user.click(screen.getByTitle('2'));

    await waitFor(() => {
      expect(names()).toContain('后来-0.ts');
    });
    // 上一页的东西确实换掉了，不是两页叠在一起。
    expect(names()).not.toContain('早期-0.ts');
  });

  /*
   * **上一页手点开的目录不跟到下一页。**
   *
   * 工作区与任务两层跨页没变，只有目录那一层换了内容。签名只数到任务层的话它一个字
   * 不动，表格不重挂——于是第二页套着上一页的展开状态开着，而「目录默认收着」
   * （`library-tree.ts`：一次 `npm install` 的依赖不该把用户自己产出的那几份埋掉）
   * 在第二页就不作数了。
   *
   * 代价照记：用户在第一页点开的那个目录，翻页回来要重点一次。收回默认是确定的，
   * 沿用一份属于另一批文件的展开状态不是。
   */
  it('同一个任务里翻页，目录退回收起', async () => {
    const user = userEvent.setup();
    render(<LibraryPane items={SAME_TASK} workspaces={WORKSPACES} sessions={SESSIONS} />);
    await expand(user, '共用');
    await waitFor(() => {
      expect(names()).toContain('早期-0.ts');
    });

    await user.click(screen.getByTitle('2'));

    await waitFor(() => {
      expect(names()).toContain('共用');
    });
    expect(names()).not.toContain('后来-0.ts');
  });
});
