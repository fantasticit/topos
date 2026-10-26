import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { FilePreviewPane } from '@/features/file-preview/index.js';

it('派生预览仍可下载原始文件', async () => {
  const original = btoa('original-content');
  const onDownloadOriginal = vi.fn(async () => ({
    name: 'report.fixture',
    mediaType: 'application/octet-stream',
    bytes: original,
  }));
  let downloaded: HTMLAnchorElement | undefined;
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
    downloaded = document.querySelector<HTMLAnchorElement>('a[download]') ?? undefined;
  });
  try {
    render(
      <FilePreviewPane
        item={{
          id: 'file-1',
          name: 'report.fixture',
          mediaType: 'text/plain',
          bytes: btoa('preview'),
        }}
        metadata={{ mediaType: 'application/octet-stream', bytes: 13, updatedAt: 1 }}
        onDownloadOriginal={onDownloadOriginal}
        onClose={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: '下载原文件' }));
    expect(onDownloadOriginal).toHaveBeenCalledOnce();
    expect(downloaded?.download).toBe('report.fixture');
    expect(downloaded?.href).toContain(original);
  } finally {
    click.mockRestore();
  }
});
