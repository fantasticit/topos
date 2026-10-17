import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { PreviewOverlay } from '@/surface/library/ui/LibraryOverlays.js';

afterEach(cleanup);

it('HTML 预览提供创建协作页面动作并带上来源工作区', () => {
  const create = vi.fn(async () => undefined);
  render(
    <PreviewOverlay
      item={{
        id: 'file-1',
        name: 'report.html',
        mediaType: 'text/html',
        bytes: 'PGgxPk9LPC9oMT4=',
      }}
      metadata={{
        id: 'file-1',
        name: 'report.html',
        workspaceId: 'workspace-1',
        kind: 'document',
        status: 'available',
        bytes: 11,
        createdAt: 1,
        mediaType: 'text/html',
        sessionId: 's1',
      }}
      onCreatePage={create}
      onClose={() => undefined}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '创建协作页面' }));
  expect(create).toHaveBeenCalledWith('file-1', 'workspace-1');
});
