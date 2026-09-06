/**
 * **点一个已清理的产物，界面要说得出它去哪了。**
 *
 * 资料库列出了墓碑（已清理的产物仍有元数据），而点它此前什么都不发生——用户
 * 只能干瞪眼：他记得上次有一份报告，现在点不开，系统对此一个字都不说。
 *
 * 判据落在 `data-explain-kind` 上：三种结局（available / cleaned / missing）的
 * 后续处置完全不同，界面必须分得开，而不是笼统地"打不开"。文案不做断言。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LibraryPane } from '@/features/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

afterEach(() => {
  cleanup();
});

const ROW: LibraryRow = {
  id: 'a1',
  name: '报告.md',
  kind: 'document',
  status: 'available',
  bytes: 12,
  createdAt: 1,
  mediaType: 'text/markdown',
  sessionId: 's1',
};

const CLEANED: LibraryRow = { ...ROW, id: 'gone', name: '旧报告.md', status: 'cleaned' };

describe('产物详情在资料库里的落点', () => {
  it('点已清理的产物去问一句解释——那正是它此前说不出的话', async () => {
    const user = userEvent.setup();
    const explain = vi.fn(async (id: string) => ({
      id,
      kind: 'cleaned' as const,
      name: '旧报告.md',
      text: '已过期清理。',
    }));
    render(<LibraryPane items={[CLEANED]} onExplain={explain} />);

    await user.click(document.querySelector('[data-library-id="gone"]')!);

    expect(explain).toHaveBeenCalledWith('gone');
  });

  it('解释里的结局露在界面上，三种结局分得开', async () => {
    const user = userEvent.setup();
    render(
      <LibraryPane
        items={[CLEANED]}
        onExplain={async (id) => ({ id, kind: 'cleaned' as const, text: '已过期清理。' })}
      />,
    );

    await user.click(document.querySelector('[data-library-id="gone"]')!);

    expect(
      document.querySelector('[data-explain-overlay]')?.getAttribute('data-explain-kind'),
    ).toBe('cleaned');
  });

  it('已清理的产物仍然不去取回——取不回来的东西不该发起取回', async () => {
    const user = userEvent.setup();
    const retrieve = vi.fn();
    render(
      <LibraryPane
        items={[CLEANED]}
        onRetrieve={retrieve}
        onExplain={async (id) => ({ id, kind: 'cleaned' as const, text: '已过期清理。' })}
      />,
    );

    await user.click(document.querySelector('[data-library-id="gone"]')!);

    expect(retrieve).not.toHaveBeenCalled();
  });

  it('可用的产物照旧走预览，不弹解释', async () => {
    const user = userEvent.setup();
    const explain = vi.fn();
    render(
      <LibraryPane
        items={[ROW]}
        onExplain={explain}
        onRetrieve={async () => ({ mediaType: 'text/markdown', bytes: 'aGVsbG8=' })}
      />,
    );

    await user.click(document.querySelector('[data-library-id="a1"]')!);

    expect([
      explain.mock.calls.length,
      document.querySelector('[data-preview-overlay]')?.getAttribute('data-preview-id'),
    ]).toEqual([0, 'a1']);
  });

  /*
   * 列表是一份快照：列完之后它可能刚好被清理掉。此时取回落空，而"什么都不发生"
   * 又回到了原来那个哑巴状态——去问一句，把真实结局说出来。
   */
  it('取回落空时退回去问解释，而不是静默什么都不做', async () => {
    const user = userEvent.setup();
    render(
      <LibraryPane
        items={[ROW]}
        onRetrieve={async () => undefined}
        onExplain={async (id) => ({ id, kind: 'missing' as const, text: '从未出现过。' })}
      />,
    );

    await user.click(document.querySelector('[data-library-id="a1"]')!);

    expect(
      document.querySelector('[data-explain-overlay]')?.getAttribute('data-explain-kind'),
    ).toBe('missing');
  });

  it('宿主给不出解释时不弹一个空壳浮层', async () => {
    const user = userEvent.setup();
    render(<LibraryPane items={[CLEANED]} onExplain={async () => undefined} />);

    await user.click(document.querySelector('[data-library-id="gone"]')!);

    expect(document.querySelector('[data-explain-overlay]')).toBeNull();
  });
});
