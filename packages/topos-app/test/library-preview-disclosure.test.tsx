import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LibraryPane } from '@/AppLibrary.js';
import type { LibraryRow } from '@/live-state.js';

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
});
