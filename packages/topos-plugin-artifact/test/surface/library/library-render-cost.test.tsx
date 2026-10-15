/**
 * **「我的文件」页：入参没变，就不重新筛选、不重新折树。**
 *
 * 这一页挂在根组件下，后台任务流式输出时每一帧都随之重渲。它的筛选本来按
 * `useMemo` 记着，但依赖里的产物表是每次渲染现过滤出来的新数组，于是记忆每帧失效：
 * 最多两千行每帧折一遍重复项、按会话解析一遍标题、再建一遍树。判据数的是标题解析的
 * 调用次数——它只在筛选那一步里发生。
 */
import { act, cleanup, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { type LibraryRow } from '@/surface/library/model/library-row.js';

const counts = vi.hoisted(() => ({ mention: 0 }));

vi.mock('@topos/ui/shared/lib/mention.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@topos/ui/shared/lib/mention.js')>();
  return {
    ...actual,
    mentionPlainText: (...args: Parameters<typeof actual.mentionPlainText>) => {
      counts.mention += 1;
      return actual.mentionPlainText(...args);
    },
  };
});

const { LibraryPane } = await import('@/surface/library/ui/AppLibrary.js');

afterEach(cleanup);

const ITEMS: readonly LibraryRow[] = Array.from({ length: 20 }, (_value, index) => ({
  id: `a${String(index)}`,
  name: `report-${String(index)}.md`,
  kind: 'document',
  status: 'available',
  bytes: 1024,
  createdAt: 1_700_000_000_000 + index,
  mediaType: 'text/markdown',
  sessionId: 's1',
  digest: `d${String(index)}`,
}));
const SESSIONS = [{ sessionId: 's1', workspaceId: 'w1', preview: '整理周报' }];

it('父组件重渲时不重新筛选', () => {
  let bump = (): void => undefined;
  function Parent() {
    const [tick, setTick] = useState(0);
    bump = () => setTick((value) => value + 1);
    return (
      <div data-tick={tick}>
        <LibraryPane items={ITEMS} sessions={SESSIONS} />
      </div>
    );
  }
  render(<Parent />);
  counts.mention = 0;
  act(() => bump());
  act(() => bump());
  expect(counts.mention).toBe(0);
});
