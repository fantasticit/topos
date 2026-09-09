import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
        onConfirm={(id, root) => {
          created.push({ id, root });
        }}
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
      <CreateWorkspaceModal
        open
        onClose={() => undefined}
        onConfirm={(id) => {
          created.push(id);
        }}
      />,
    );

    await userEvent.click(
      view.container.ownerDocument.querySelector('[data-workspace-pick-folder]') as Element,
    );
    await waitFor(() => {
      expect(created).toEqual([]);
    });
  });

  it('输入名称创建成功后才关闭对话框', async () => {
    const close = vi.fn();
    const confirm = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    const view = render(<CreateWorkspaceModal open onClose={close} onConfirm={confirm} />);

    await user.type(
      view.container.ownerDocument.querySelector('[data-workspace-name]') as Element,
      '产品研发',
    );
    await user.click(
      view.container.ownerDocument.querySelector('[data-workspace-create-confirm]') as Element,
    );

    await waitFor(() => expect(confirm).toHaveBeenCalledWith('产品研发'));
    expect(close).toHaveBeenCalledOnce();
  });

  it('创建失败时保留名称与对话框，说明原因并允许重试', async () => {
    const close = vi.fn();
    const confirm = vi
      .fn()
      .mockRejectedValueOnce(new Error('目录不可写'))
      .mockResolvedValue(undefined);
    const user = userEvent.setup();
    const view = render(<CreateWorkspaceModal open onClose={close} onConfirm={confirm} />);
    const input = view.container.ownerDocument.querySelector('[data-workspace-name]') as Element;

    await user.type(input, '产品研发');
    await user.click(
      view.container.ownerDocument.querySelector('[data-workspace-create-confirm]') as Element,
    );

    expect((await view.findByRole('alert')).textContent).toContain('目录不可写');
    expect((input as HTMLInputElement).value).toBe('产品研发');
    expect(close).not.toHaveBeenCalled();

    await user.click(
      view.container.ownerDocument.querySelector('[data-workspace-create-confirm]') as Element,
    );
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
  });

  it('连接已有目录失败时保留对话框并允许再次选择', async () => {
    const close = vi.fn();
    const confirm = vi
      .fn()
      .mockRejectedValueOnce(new Error('工作区名称冲突'))
      .mockResolvedValue(undefined);
    window.__TOPOS_PICK_FOLDER = async () => '/Users/zhaoxu/Documents/agent-runtime';
    const user = userEvent.setup();
    const view = render(<CreateWorkspaceModal open onClose={close} onConfirm={confirm} />);
    const picker = view.container.ownerDocument.querySelector(
      '[data-workspace-pick-folder]',
    ) as Element;

    await user.click(picker);
    expect((await view.findByRole('alert')).textContent).toContain('工作区名称冲突');
    expect(close).not.toHaveBeenCalled();

    await user.click(picker);
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
  });
});
