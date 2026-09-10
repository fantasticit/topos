// @vitest-environment jsdom
/**
 * **没有原生目录选择器时，用对话框把一条绝对路径点出来。**
 *
 * 判据全落在**这次挑出来的是哪条路径**上：进下一级、回上一级、确认、取消各自
 * 兑现成什么。不断言文案，也不断言颜色——那两样改一次就红，而它们不是这条路要守的东西。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useFolderBrowser } from '@/features/workspaces/application/use-folder-browser.js';
import { FolderBrowserModal } from '@/features/workspaces/ui/FolderBrowserModal.js';
import type { DirectoryListing } from '@/features/workspaces/model/directory-browse.js';
import type { WorkspaceService } from '@/features/workspaces/model/workspaces-service.js';

afterEach(cleanup);

const TREE: Readonly<Record<string, DirectoryListing>> = {
  '/home/me': {
    path: '/home/me',
    parent: null,
    directories: [
      { name: '项目', path: '/home/me/项目' },
      { name: '文档', path: '/home/me/文档' },
    ],
    truncated: false,
    hidden: 2,
  },
  '/home/me/项目': {
    path: '/home/me/项目',
    parent: '/home/me',
    directories: [{ name: '前端', path: '/home/me/项目/前端' }],
    truncated: false,
    hidden: 0,
  },
  '/home/me/文档': {
    path: '/home/me/文档',
    parent: '/home/me',
    directories: [{ name: '合同', path: '/home/me/文档/合同' }],
    truncated: false,
    hidden: 0,
  },
  '/home/me/项目/前端': {
    path: '/home/me/项目/前端',
    parent: '/home/me/项目',
    directories: [],
    truncated: false,
    hidden: 0,
  },
};

function serviceOf(
  browse: (target: string | undefined) => Promise<DirectoryListing>,
): WorkspaceService {
  return {
    loadWorkspaceFiles: async () => ({ files: [], truncated: false }),
    browseDirectories: browse,
  };
}

const WALKABLE = serviceOf(async (target) => {
  const listing = TREE[target ?? '/home/me'];
  if (listing === undefined) {
    throw new Error(`用例没有为 ${String(target)} 准备目录`);
  }
  return listing;
});

/** 一个只做两件事的宿主组件：按钮打开选择器，把兑现的结果记下来。 */
function Harness(props: {
  service: WorkspaceService | undefined;
  picked: (path?: string) => void;
}) {
  const { pick, browser } = useFolderBrowser(props.service);
  return (
    <>
      <button
        type="button"
        data-open-picker="true"
        disabled={pick === undefined}
        onClick={() => {
          void pick?.().then(props.picked);
        }}
      >
        选择目录
      </button>
      <FolderBrowserModal browser={browser} />
    </>
  );
}

function node(selector: string): HTMLElement {
  const found = document.querySelector(selector);
  if (found === null) {
    throw new Error(`界面上没有 ${selector}`);
  }
  return found as HTMLElement;
}

async function openPicker(service: WorkspaceService, picked: (path?: string) => void) {
  const user = userEvent.setup();
  render(<Harness service={service} picked={picked} />);
  await user.click(node('[data-open-picker]'));
  await waitFor(() => {
    expect(document.querySelector('[data-folder-entry]')).not.toBeNull();
  });
  return user;
}

describe('目录浏览器', () => {
  it('进下一级、回上一级，确认时交出当前这一级的绝对路径', async () => {
    const picked = vi.fn();
    const user = await openPicker(WALKABLE, picked);

    await user.click(node('[data-folder-entry="/home/me/项目"]'));
    await waitFor(() => {
      expect(node('[data-folder-path]').getAttribute('data-folder-path')).toBe('/home/me/项目');
    });

    await user.click(node('[data-folder-up]'));
    await waitFor(() => {
      expect(node('[data-folder-path]').getAttribute('data-folder-path')).toBe('/home/me');
    });

    await user.click(node('[data-folder-entry="/home/me/项目"]'));
    await waitFor(() => {
      expect(node('[data-folder-path]').getAttribute('data-folder-path')).toBe('/home/me/项目');
    });
    await user.click(node('[data-folder-confirm]'));

    await waitFor(() => {
      expect(picked).toHaveBeenCalledWith('/home/me/项目');
    });
  });

  it('走到顶端时上不去了', async () => {
    const picked = vi.fn();
    await openPicker(WALKABLE, picked);

    expect((node('[data-folder-up]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('没有子目录的那一级仍然选得中——它常常正是用户要的那个', async () => {
    const picked = vi.fn();
    const user = await openPicker(WALKABLE, picked);

    await user.click(node('[data-folder-entry="/home/me/项目"]'));
    await waitFor(() => {
      expect(document.querySelector('[data-folder-entry="/home/me/项目/前端"]')).not.toBeNull();
    });
    await user.click(node('[data-folder-entry="/home/me/项目/前端"]'));
    await waitFor(() => {
      expect(document.querySelector('[data-folder-notice="empty"]')).not.toBeNull();
    });
    await user.click(node('[data-folder-confirm]'));

    await waitFor(() => {
      expect(picked).toHaveBeenCalledWith('/home/me/项目/前端');
    });
  });

  it('取消兑现成"没有选"，不是空串——空串会把已经填好的目录清掉', async () => {
    const picked = vi.fn();
    const user = await openPicker(WALKABLE, picked);

    await user.click(node('[data-folder-cancel]'));

    await waitFor(() => {
      expect(picked).toHaveBeenCalledWith(undefined);
    });
    expect(document.querySelector('[data-folder-browser]')).toBeNull();
  });

  it('读不出来时摆的是宿主那句话，不是空态；此时不许确认', async () => {
    const picked = vi.fn();
    const user = userEvent.setup();
    const failing = serviceOf(async (target) => {
      if (target === undefined) {
        return TREE['/home/me']!;
      }
      throw new Error('没有读取该目录的权限。');
    });
    render(<Harness service={failing} picked={picked} />);
    await user.click(node('[data-open-picker]'));
    await waitFor(() => {
      expect(document.querySelector('[data-folder-entry]')).not.toBeNull();
    });

    await user.click(node('[data-folder-entry="/home/me/项目"]'));

    await waitFor(() => {
      expect(document.querySelector('[data-folder-notice="failed"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-folder-notice="empty"]')).toBeNull();
    expect((node('[data-folder-confirm]') as HTMLButtonElement).disabled).toBe(true);
    expect(picked).not.toHaveBeenCalled();
  });

  it('先发的慢应答回来时不覆盖后发的快应答', async () => {
    const picked = vi.fn();
    const user = userEvent.setup();
    const gates = new Map<string, () => void>();
    const slow = serviceOf(async (target) => {
      const listing = TREE[target ?? '/home/me'];
      if (listing === undefined) {
        throw new Error(`用例没有为 ${String(target)} 准备目录`);
      }
      if (target === '/home/me/项目') {
        await new Promise<void>((resolve) => gates.set('项目', resolve));
      }
      return listing;
    });
    render(<Harness service={slow} picked={picked} />);
    await user.click(node('[data-open-picker]'));
    await waitFor(() => {
      expect(document.querySelector('[data-folder-entry]')).not.toBeNull();
    });

    // 先点「项目」（慢），不等它回来就点「文档」（快）。
    await user.click(node('[data-folder-entry="/home/me/项目"]'));
    await user.click(node('[data-folder-entry="/home/me/文档"]'));
    await waitFor(() => {
      expect(gates.has('项目')).toBe(true);
    });
    gates.get('项目')?.();

    await waitFor(() => {
      expect(node('[data-folder-confirm]').hasAttribute('disabled')).toBe(false);
    });
    await user.click(node('[data-folder-confirm]'));
    await waitFor(() => {
      expect(picked).toHaveBeenCalledWith('/home/me/文档');
    });
  });

  it('接不上后台服务时连入口都不给', () => {
    render(<Harness service={undefined} picked={() => undefined} />);

    expect((node('[data-open-picker]') as HTMLButtonElement).disabled).toBe(true);
  });
});
