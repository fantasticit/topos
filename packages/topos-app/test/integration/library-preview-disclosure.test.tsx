import { retrievePayloadOf } from '@/features/library/data/library-commands.js';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LibraryPane } from '@/features/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

afterEach(cleanup);

const FILE: LibraryRow = {
  id: 'report',
  name: 'report.md',
  kind: 'document',
  status: 'available',
  bytes: 8,
  createdAt: 1_700_000_000_000,
  mediaType: 'text/markdown',
  sessionId: 's1',
  workspaceId: 'main',
  digest: 'digest',
};

describe('资料库预览的渐进披露', () => {
  it('默认只显示文件列表，点文件后才打开预览，关闭后恢复单栏', async () => {
    render(
      <LibraryPane
        items={[FILE]}
        onRetrieve={() => Promise.resolve({ mediaType: 'text/plain', bytes: btoa('preview body') })}
      />,
    );

    const content = document.querySelector('[data-library-content]');
    expect(content?.getAttribute('data-preview-open')).toBe('false');
    expect(document.querySelector('[data-preview-overlay]')).toBeNull();

    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    await waitFor(() => {
      expect(document.querySelector('[data-preview-overlay]')).not.toBeNull();
    });
    expect(content?.getAttribute('data-preview-open')).toBe('true');

    fireEvent.click(document.querySelector('[data-close-preview]') as Element);
    expect(document.querySelector('[data-preview-overlay]')).toBeNull();
    expect(content?.getAttribute('data-preview-open')).toBe('false');
  });

  it('按文件名识别误标媒体类型的 Markdown，并渲染可交互内容', async () => {
    render(
      <LibraryPane
        items={[FILE]}
        onRetrieve={() =>
          Promise.resolve({
            mediaType: 'application/octet-stream',
            bytes: btoa('[Topos](https://localhost/docs)'),
          })
        }
      />,
    );

    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    await waitFor(() => {
      expect(document.querySelector('[data-preview-mode="markdown"]')).not.toBeNull();
    });
    expect(
      document.querySelector('[data-preview-markdown] a[href="https://localhost/docs"]'),
    ).not.toBeNull();
  });

  it('预览面板支持拖拽和键盘调整宽度', async () => {
    render(
      <LibraryPane
        items={[FILE]}
        onRetrieve={() => Promise.resolve({ mediaType: 'text/plain', bytes: btoa('body') })}
      />,
    );

    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());

    /*
     * **点名要预览区那一根。** 表头上的列宽拖条也是 `role="separator"`，而它们排在
     * 前面——按角色取第一个会拿到「名称」那一列。`data-library-preview-resize` 是这一根
     * 自己的钩子（`library-preview-resize.tsx`），本来就是为这件事留的。
     */
    const separator = document.querySelector('[data-library-preview-resize]') as HTMLElement;
    expect(separator).not.toBeNull();
    expect(separator.getAttribute('aria-valuenow')).toBe('384');
    fireEvent.keyDown(separator, { key: 'ArrowLeft' });
    expect(separator.getAttribute('aria-valuenow')).toBe('408');
  });
});

it('取回响应保留真实文件名，元数据尚未加载时预览不使用标识作为文件名', async () => {
  const { openLibraryRow } = await import('@/features/library/ui/AppLibrary.js');
  const item = {
    id: 'opaque-id',
    name: 'opaque-id',
    kind: 'other',
    status: 'available',
    bytes: 0,
    createdAt: 0,
    mediaType: 'application/octet-stream',
    sessionId: 'session',
  };
  let preview: unknown;
  await openLibraryRow(
    item,
    {
      onRetrieve: async () =>
        retrievePayloadOf({ name: 'index.html', mediaType: 'text/html', bytes: 'BODY' }),
    },
    (value) => {
      preview = value;
    },
    () => {},
  );
  expect(preview).toMatchObject({ name: 'index.html', id: 'opaque-id', bytes: 'BODY' });
});
