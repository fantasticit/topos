import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { PreviewOverlay } from '@/surface/library/ui/LibraryOverlays.js';

afterEach(cleanup);

it('本地产物预览可发起回存云端资料', () => {
  const save = vi.fn(async () => undefined);
  render(
    <PreviewOverlay
      item={{
        id: 'artifact-1',
        name: '成果.md',
        mediaType: 'text/markdown',
        bytes: 'IyDmiJDmnpw=',
      }}
      onSaveCloud={save}
      onClose={() => undefined}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '保存到云端资料' }));
  expect(save).toHaveBeenCalledWith('artifact-1', undefined, '成果.md');
});
