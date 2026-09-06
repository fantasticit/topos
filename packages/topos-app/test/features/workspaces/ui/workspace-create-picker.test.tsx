import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { CreateWorkspaceModal } from '@/features/workspaces/ui/CreateWorkspaceModal.js';

afterEach(() => {
  cleanup();
  delete window.__TOPOS_PICK_FOLDER;
});

describe('工作区页面添加已有目录', () => {
  it('通过系统选择器把目录名与完整路径一起交给宿主', async () => {
    const created: { id: string; root?: string | undefined }[] = [];
    window.__TOPOS_PICK_FOLDER = async () => '/Users/zhaoxu/Documents/agent-runtime';
    const view = render(
      <CreateWorkspaceModal
        open
        onClose={() => undefined}
        onConfirm={(id, root) => created.push({ id, root })}
      />,
    );

    await userEvent.click(
      view.container.ownerDocument.querySelector('[data-workspace-pick-folder]') as Element,
    );

    await waitFor(() => {
      expect(created).toEqual([
        { id: 'agent-runtime', root: '/Users/zhaoxu/Documents/agent-runtime' },
      ]);
    });
  });

  it('取消系统选择器时不创建工作区', async () => {
    const created: string[] = [];
    window.__TOPOS_PICK_FOLDER = async () => undefined;
    const view = render(
      <CreateWorkspaceModal open onClose={() => undefined} onConfirm={(id) => created.push(id)} />,
    );

    await userEvent.click(
      view.container.ownerDocument.querySelector('[data-workspace-pick-folder]') as Element,
    );
    await waitFor(() => {
      expect(created).toEqual([]);
    });
  });
});
