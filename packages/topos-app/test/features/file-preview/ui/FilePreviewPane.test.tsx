import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { FilePreviewPane } from '@/features/file-preview/index.js';

it('DOCX 派生 PDF 预览仍可下载原始 DOCX', async () => {
  const original = btoa('original-docx');
  const onDownloadOriginal = vi.fn(async () => ({
    name: 'report.docx',
    mediaType: 'application/zip',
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
          name: 'report.docx',
          mediaType: 'application/pdf',
          bytes: btoa('%PDF'),
        }}
        metadata={{ mediaType: 'application/zip', bytes: 13, updatedAt: 1 }}
        onDownloadOriginal={onDownloadOriginal}
        onClose={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: '下载原文件' }));
    expect(onDownloadOriginal).toHaveBeenCalledOnce();
    expect(downloaded?.download).toBe('report.docx');
    expect(downloaded?.href).toContain(original);
  } finally {
    click.mockRestore();
  }
});
