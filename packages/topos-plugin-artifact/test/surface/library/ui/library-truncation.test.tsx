/**
 * 「我的文件」页顶的截断交代（自 App 迁入，硬切 C3c）：owner 按上限没回的件数必须说出来。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { LibraryRow } from '@/surface/library/model/library-row.js';
import { LibraryPane } from '@/surface/library/ui/AppLibrary.js';

afterEach(cleanup);

function rowOf(id: string): LibraryRow {
  return {
    id,
    name: `${id}.md`,
    kind: 'document',
    status: 'available',
    bytes: 1,
    createdAt: 1,
    mediaType: 'text/markdown',
    sessionId: 's1',
    workspaceId: 'w1',
  };
}

describe('「我的文件」页顶的截断交代', () => {
  it('「我的文件」那一页顶上同样说得出', () => {
    const view = render(<LibraryPane items={[rowOf('a1')]} omitted={59_162} />);

    expect(
      view.container
        .querySelector('[data-library-truncated-surface="library"]')
        ?.getAttribute('data-library-truncated'),
    ).toBe('59162');
  });

  it('「我的文件」没截断时不出现', () => {
    const view = render(<LibraryPane items={[rowOf('a1')]} />);

    expect(view.container.querySelector('[data-library-truncated]')).toBeNull();
  });
});
