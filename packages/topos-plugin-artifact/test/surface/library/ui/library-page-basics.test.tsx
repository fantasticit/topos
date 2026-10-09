/**
 * 「我的文件」页的基本行为（自 App 的整壳用例迁入隔离界面，硬切 C3c）：已清理与可用分得开、
 * 按类型与名称收窄、点可用项打开预览而已清理项不取回。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { LibraryRow } from '@/surface/library/model/library-row.js';
import { LibraryPane } from '@/surface/library/ui/AppLibrary.js';

afterEach(() => {
  cleanup();
});

function libraryItem(partial: Partial<LibraryRow> & Pick<LibraryRow, 'id'>): LibraryRow {
  return {
    name: partial.name ?? partial.id,
    kind: 'document',
    status: 'available',
    bytes: 12,
    createdAt: 1,
    mediaType: 'text/plain',
    sessionId: 's1',
    ...partial,
  };
}

async function pickLibraryKind(
  user: ReturnType<typeof userEvent.setup>,
  kind: string,
): Promise<void> {
  await user.click(document.querySelector('[data-library-kind-filter] [role="combobox"]')!);
  await user.click(document.querySelector(`[data-kind-option="${kind}"]`)!);
}

describe('「我的文件」页', () => {
  it('资料库列表能区分已清理与可用，已清理不可取回', async () => {
    render(
      <LibraryPane
        items={[
          libraryItem({
            id: 'ok',
            name: 'notes.md',
            status: 'available',
            kind: 'document',
            mediaType: 'text/markdown',
          }),
          libraryItem({
            id: 'gone',
            name: 'old.bin',
            status: 'cleaned',
            kind: 'other',
            mediaType: 'application/octet-stream',
          }),
        ]}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-library-id="gone"]')).not.toBeNull());
    expect(document.querySelector('[data-library-id="gone"]')?.getAttribute('data-retrieve')).toBe(
      'blocked',
    );
    expect(
      document.querySelector('[data-library-id="ok"]')?.getAttribute('data-library-status'),
    ).toBe('available');
    expect(document.querySelector('[data-library-cloud]')).toBeNull();
  });

  it('资料库扁表可按类型和名称收窄', async () => {
    const user = userEvent.setup();
    render(
      <LibraryPane
        items={[
          libraryItem({
            id: 'a',
            name: 'chart.svg',
            kind: 'image',
            mediaType: 'image/svg+xml',
            sessionId: 's1',
          }),
          libraryItem({
            id: 'b',
            name: 'notes.md',
            kind: 'document',
            mediaType: 'text/markdown',
            sessionId: 's2',
          }),
        ]}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-library-id="a"]')).not.toBeNull());
    expect(document.querySelector('[data-library-group]')).toBeNull();
    expect(document.querySelector('[data-library-id="b"]')).not.toBeNull();
    await pickLibraryKind(user, 'image');
    expect(document.querySelector('[data-library-id="a"]')).not.toBeNull();
    expect(document.querySelector('[data-library-id="b"]')).toBeNull();
    await pickLibraryKind(user, '');
    await user.type(document.querySelector('[data-library-search]')!, 'notes');
    expect(document.querySelector('[data-library-id="b"]')).not.toBeNull();
    expect(document.querySelector('[data-library-id="a"]')).toBeNull();
  });

  it('点可用项打开预览，已清理项不取回', async () => {
    const user = userEvent.setup();
    const retrieved: string[] = [];
    render(
      <LibraryPane
        items={[
          libraryItem({ id: 'txt', name: 'readme.md', mediaType: 'text/markdown', bytes: 5 }),
          libraryItem({ id: 'gone', name: 'old.bin', status: 'cleaned' }),
        ]}
        onRetrieve={async (id) => {
          retrieved.push(id);
          return { mediaType: 'text/markdown', bytes: 'aGVsbG8=' };
        }}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-library-id="gone"]')).not.toBeNull());
    await user.click(document.querySelector('[data-library-id="gone"]')!);
    expect(retrieved).toEqual([]);
    expect(document.querySelector('[data-preview-overlay]')).toBeNull();
    await user.click(document.querySelector('[data-library-id="txt"]')!);
    expect(retrieved).toEqual(['txt']);
    expect(
      document.querySelector('[data-preview-overlay]')?.getAttribute('data-preview-mode'),
    ).toBe('markdown');
  });
});
