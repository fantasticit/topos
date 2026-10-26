import { retrievePayloadOf } from '@topos/ui/shared/file-preview/model/index.js';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LibraryPane } from '@/surface/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/surface/library/model/library-row.js';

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
  it('慢速文件的加载占位与就绪预览占用同一布局', async () => {
    let finish: ((value: { mediaType: string; bytes: string }) => void) | undefined;
    const pending = new Promise<{ mediaType: string; bytes: string }>((resolve) => {
      finish = resolve;
    });
    render(<LibraryPane items={[FILE]} onRetrieve={() => pending} />);
    const content = document.querySelector('[data-library-content]');
    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-preview-loading]')).not.toBeNull());
    expect(content?.getAttribute('data-preview-open')).toBe('true');
    await act(async () => finish?.({ mediaType: 'text/plain', bytes: btoa('ready') }));
    await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());
    expect(content?.getAttribute('data-preview-open')).toBe('true');
  });
  it('读取失败时显示当前文件的错误且不留下未处理的拒绝', async () => {
    render(
      <LibraryPane
        items={[FILE]}
        onRetrieve={() => Promise.reject(new Error('文件在读取时发生变化，请重新预览。'))}
      />,
    );
    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-preview-error]')).not.toBeNull());
  });
  it('预览处理失败并返回原件时显示失败降级而非格式不支持', async () => {
    render(
      <LibraryPane
        items={[{ ...FILE, name: 'report.docx', mediaType: 'application/zip' }]}
        onRetrieve={() =>
          Promise.resolve({
            mediaType: 'application/zip',
            bytes: btoa('original'),
            previewFailed: true,
          })
        }
      />,
    );
    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    await waitFor(() =>
      expect(
        document.querySelector('[data-preview-degraded-reason="processing-failed"]'),
      ).not.toBeNull(),
    );
  });
  it('预览取回异常时不展示内部错误文本', async () => {
    render(
      <LibraryPane
        items={[FILE]}
        onRetrieve={() => Promise.reject(new Error('private/internal/path: permission denied'))}
      />,
    );
    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-preview-error]')).not.toBeNull());
    expect(document.querySelector('[data-preview-error]')?.textContent).not.toContain(
      'private/internal/path',
    );
  });
  it('切换到读取失败的文件后不继续显示上一份预览', async () => {
    let calls = 0;
    render(
      <LibraryPane
        items={[FILE]}
        onRetrieve={() =>
          calls++ === 0
            ? Promise.resolve({ mediaType: 'text/plain', bytes: btoa('old') })
            : Promise.reject(new Error('读取失败'))
        }
      />,
    );
    const row = document.querySelector('[data-library-id="report"]') as Element;
    fireEvent.click(row);
    await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());
    fireEvent.click(row);
    await waitFor(() => expect(document.querySelector('[data-preview-error]')).not.toBeNull());
    expect(document.querySelector('[data-preview-overlay]')).toBeNull();
  });
  it('后选文件先完成时，旧文件的迟到结果不覆盖当前预览', async () => {
    let finishFirst: ((value: { mediaType: string; bytes: string }) => void) | undefined;
    let calls = 0;
    let firstSignal: AbortSignal | undefined;
    const first = new Promise<{ mediaType: string; bytes: string }>((resolve) => {
      finishFirst = resolve;
    });
    render(
      <LibraryPane
        items={[FILE]}
        onRetrieve={(_id, _workspaceId, signal) => {
          if (calls++ === 0) {
            firstSignal = signal;
            return first;
          }
          return Promise.resolve({ mediaType: 'text/plain', bytes: btoa('second') });
        }}
      />,
    );
    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    expect(firstSignal?.aborted).toBe(true);
    await waitFor(() =>
      expect(document.querySelector('[data-preview-overlay]')?.textContent).toContain('second'),
    );
    await act(async () => finishFirst?.({ mediaType: 'text/plain', bytes: btoa('first') }));
    expect(document.querySelector('[data-preview-overlay]')?.textContent).toContain('second');
  });
  it('旧文件的迟到错误不覆盖新预览', async () => {
    let failFirst: ((cause: Error) => void) | undefined;
    let calls = 0;
    const first = new Promise<{ mediaType: string; bytes: string }>((_resolve, reject) => {
      failFirst = reject;
    });
    render(
      <LibraryPane
        items={[FILE]}
        onRetrieve={() =>
          calls++ === 0
            ? first
            : Promise.resolve({ mediaType: 'text/plain', bytes: btoa('second') })
        }
      />,
    );
    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());
    await act(async () => failFirst?.(new Error('迟到错误')));
    expect(document.querySelector('[data-preview-error]')).toBeNull();
  });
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
  const { openLibraryRow } = await import('@/surface/library/ui/AppLibrary.js');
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
