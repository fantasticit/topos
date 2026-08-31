import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MarkdownContext } from '@/ui/PluginMarkdown.js';
import { LibraryPane } from '@/ui/AppLibrary.js';
import type { LibraryRow } from '@/ui/contracts.js';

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

  it('按文件名识别误标媒体类型并把原文交给Markdown渲染端口', async () => {
    const mount = vi.fn(() => ({ update: vi.fn(), dispose: vi.fn() }));
    render(
      <MarkdownContext.Provider value={{ mount }}>
        <LibraryPane
          items={[FILE]}
          onRetrieve={() =>
            Promise.resolve({
              mediaType: 'application/octet-stream',
              bytes: btoa('[Topos](https://localhost/docs)'),
            })
          }
        />
      </MarkdownContext.Provider>,
    );

    fireEvent.click(document.querySelector('[data-library-id="report"]') as Element);
    await waitFor(() => {
      expect(document.querySelector('[data-preview-mode="markdown"]')).not.toBeNull();
    });
    expect(mount).toHaveBeenCalledWith(expect.any(HTMLElement), {
      text: '[Topos](https://localhost/docs)',
      live: false,
    });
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

    const separator = document.querySelector('[role="separator"]') as HTMLElement;
    expect(separator).not.toBeNull();
    expect(separator.getAttribute('aria-valuenow')).toBe('384');
    fireEvent.keyDown(separator, { key: 'ArrowLeft' });
    expect(separator.getAttribute('aria-valuenow')).toBe('408');
  });
});
