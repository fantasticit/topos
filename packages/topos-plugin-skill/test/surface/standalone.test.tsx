// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { SkillInstaller } from '@/surface/SkillInstaller.js';
import type { SkillSurfaceService } from '@/surface/skill-surface-service.js';
import { SkillCatalog } from '@/surface/standalone.js';

beforeAll(() => {
  const getComputedStyle = window.getComputedStyle.bind(window);
  window.getComputedStyle = (element: Element) => getComputedStyle(element);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
  Object.defineProperty(window, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  });
});

afterEach(cleanup);

/** antd 收起浮层后节点仍在，只是被藏起来。 */
function visible(node: Element): boolean {
  return node.closest('.ant-dropdown-hidden') === null;
}

function fixtureOf(initial: readonly Record<string, unknown>[], stateError = false) {
  let items = initial;
  const call = vi.fn(async () => undefined);
  const callControl = vi.fn(
    async (method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> => {
      if (method === 'skill.list') {
        return items;
      }
      if (method === 'skill.state') {
        return stateError
          ? { disabled: [], error: true }
          : { disabled: items.filter((item) => item.enabled === false).map((item) => item.name) };
      }
      if (method === 'skill.set-enabled') {
        items = items.map((item) =>
          item.name === params?.name ? { ...item, enabled: params?.enabled } : item,
        );
        return { name: params?.name, enabled: params?.enabled };
      }
      if (method === 'skill.remove') {
        items = items.filter((item) => item.name !== params?.name);
        return { name: params?.name, removed: true, remaining: null };
      }
      if (method === 'skill.read') {
        return { body: `# ${String(params?.name)}` };
      }
      if (method === 'skill.archive-upload.begin') {
        return { uploadId: 'upload-1' };
      }
      if (method === 'skill.archive-upload.finish') {
        return { installed: ['charts'] };
      }
      return {};
    },
  );
  return {
    client: {
      call,
      callControl,
      subscribe: vi.fn(() => () => undefined),
      report: vi.fn(async () => undefined),
      onInstances: vi.fn(() => () => undefined),
      close: vi.fn(),
    } satisfies PluginSurfaceClient,
    call,
    callControl,
  };
}

const listing = {
  currentWorkspaceId: 'ws-1',
  workspaces: [{ id: 'ws-1', name: '工作区' }],
} as const;

describe('技能插件独立界面', () => {
  it('选择本地目录并确认后调用目录安装，成功结果交给目录刷新', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const installDirectory = vi.fn(async () => ['research']);
    const onInstalled = vi.fn();
    const service = {
      installDirectory,
      pickDirectory: vi.fn(async () => '/tmp/research '),
    } as unknown as SkillSurfaceService;
    render(
      <SkillInstaller
        open
        items={[]}
        service={service}
        onClose={vi.fn()}
        onInstalled={onInstalled}
      />,
    );

    await user.click(screen.getByRole('radio', { name: '本地文件夹' }));
    expect((screen.getByRole('radio', { name: '本地文件夹' }) as HTMLInputElement).checked).toBe(
      true,
    );
    await user.click(screen.getByRole('button', { name: '选择文件夹' }));
    expect(screen.getByText('/tmp/research').textContent).toBe('/tmp/research ');
    expect(screen.queryByRole('textbox', { name: '文件夹路径' })).toBeNull();
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-primary')!);

    await waitFor(() => expect(installDirectory).toHaveBeenCalledWith('/tmp/research ', false));
    expect(onInstalled).toHaveBeenCalledWith(['research']);
  });

  it('目录安装失败时保留路径，允许明确覆盖后重试', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const installDirectory = vi
      .fn()
      .mockRejectedValueOnce(new Error('同名技能已存在'))
      .mockResolvedValueOnce(['research']);
    const onInstalled = vi.fn();
    render(
      <SkillInstaller
        open
        items={[]}
        service={
          {
            installDirectory,
            pickDirectory: vi.fn(async () => '/tmp/research'),
          } as unknown as SkillSurfaceService
        }
        onClose={vi.fn()}
        onInstalled={onInstalled}
      />,
    );
    await user.click(screen.getByRole('radio', { name: '本地文件夹' }));
    await user.click(screen.getByRole('button', { name: '选择文件夹' }));
    const install = document.querySelector('.ant-modal-footer .ant-btn-primary')!;
    await user.click(install);
    await waitFor(() => expect(screen.getByRole('alert')).not.toBeNull());
    expect(screen.getByText('/tmp/research')).not.toBeNull();
    await user.click(screen.getByRole('checkbox'));
    await user.click(install);
    await waitFor(() => expect(installDirectory).toHaveBeenLastCalledWith('/tmp/research', true));
    expect(onInstalled).toHaveBeenCalledWith(['research']);
  });

  it('未选目录及取消选择不会启用安装动作', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(
      <SkillInstaller
        open
        items={[]}
        service={{ pickDirectory: vi.fn(async () => undefined) } as unknown as SkillSurfaceService}
        onClose={vi.fn()}
        onInstalled={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('radio', { name: '本地文件夹' }));
    await user.click(screen.getByRole('button', { name: '选择文件夹' }));
    expect(
      (document.querySelector('.ant-modal-footer .ant-btn-primary') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('选择器失败时说明原因并允许重新选择', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const pickDirectory = vi
      .fn()
      .mockRejectedValueOnce(new Error('Tauri invoke pick_path failed at /Users/private'))
      .mockResolvedValueOnce('/tmp/research');
    render(
      <SkillInstaller
        open
        items={[]}
        service={{ pickDirectory } as unknown as SkillSurfaceService}
        onClose={vi.fn()}
        onInstalled={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('radio', { name: '本地文件夹' }));
    await user.click(screen.getByRole('button', { name: '选择文件夹' }));
    await waitFor(() => expect(screen.getByRole('alert')).not.toBeNull());
    expect(screen.getByRole('alert').textContent).not.toContain('Tauri invoke');
    expect(screen.getByRole('alert').textContent).not.toContain('/Users/private');
    await user.click(screen.getByRole('button', { name: '选择文件夹' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByText('/tmp/research')).not.toBeNull();
    expect(pickDirectory).toHaveBeenCalledTimes(2);
  });

  it('取消重新选择保留原路径；选择期间禁止安装和重复选择', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    let finish!: (path: string | undefined) => void;
    const pending = new Promise<string | undefined>((resolve) => {
      finish = resolve;
    });
    const pickDirectory = vi
      .fn()
      .mockResolvedValueOnce('/tmp/research')
      .mockReturnValueOnce(pending);
    render(
      <SkillInstaller
        open
        items={[]}
        service={{ pickDirectory } as unknown as SkillSurfaceService}
        onClose={vi.fn()}
        onInstalled={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('radio', { name: '本地文件夹' }));
    await user.click(screen.getByRole('button', { name: '选择文件夹' }));
    await user.click(screen.getByRole('button', { name: '选择文件夹' }));
    expect(
      (document.querySelector('.ant-modal-footer .ant-btn-primary') as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(pickDirectory).toHaveBeenCalledTimes(2);
    document.body.tabIndex = -1;
    document.body.focus();
    expect(document.activeElement).toBe(document.body);
    finish(undefined);
    await waitFor(() =>
      expect(
        (document.querySelector('.ant-modal-footer .ant-btn-primary') as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    expect(screen.getByText('/tmp/research')).not.toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '选择文件夹' })),
    );
    document.body.removeAttribute('tabindex');
  });

  it('目录安装期间锁定来源、路径与覆盖选择', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    let finish!: (names: readonly string[]) => void;
    const pending = new Promise<readonly string[]>((resolve) => {
      finish = resolve;
    });
    const installDirectory = vi.fn(() => pending);
    render(
      <SkillInstaller
        open
        items={[]}
        service={
          {
            installDirectory,
            pickDirectory: vi.fn(async () => '/tmp/research'),
          } as unknown as SkillSurfaceService
        }
        onClose={vi.fn()}
        onInstalled={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('radio', { name: '本地文件夹' }));
    await user.click(screen.getByRole('button', { name: '选择文件夹' }));
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-primary')!);
    await waitFor(() => expect(installDirectory).toHaveBeenCalledWith('/tmp/research', false));
    expect((screen.getByRole('radio', { name: '压缩包' }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '选择文件夹' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
    finish(['research']);
  });

  it('压缩包传输期间不能关闭安装弹窗', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    let finish!: (names: readonly string[]) => void;
    const pending = new Promise<readonly string[]>((resolve) => {
      finish = resolve;
    });
    const onClose = vi.fn();
    const service = { installArchive: vi.fn(() => pending) } as unknown as SkillSurfaceService;
    render(
      <SkillInstaller open items={[]} service={service} onClose={onClose} onInstalled={vi.fn()} />,
    );

    const file = new File(['abc'], 'charts.zip');
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-primary')!);
    await waitFor(() => expect(service.installArchive).toHaveBeenCalled());
    expect(
      (
        document.querySelector(
          '.ant-modal-footer .ant-btn:not(.ant-btn-primary)',
        ) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    finish(['charts']);
  });

  it('取消压缩包上传后可用同一份文件重试', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const installed = vi.fn();
    const installArchive = vi.fn<SkillSurfaceService['installArchive']>();
    installArchive.mockImplementationOnce(
      (_file, _force, options) =>
        new Promise((_resolve, reject) => {
          options?.signal.addEventListener('abort', () => reject(options.signal.reason), {
            once: true,
          });
        }),
    );
    installArchive.mockResolvedValueOnce(['charts']);
    const service = { installArchive } as unknown as SkillSurfaceService;
    render(
      <SkillInstaller
        open
        items={[]}
        service={service}
        onClose={vi.fn()}
        onInstalled={installed}
      />,
    );
    const file = new File(['abc'], 'charts.zip');
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
    const install = screen.getByRole('button', { name: /^安\s*装$/u });
    await user.click(install);
    await user.click(screen.getByRole('button', { name: '取消上传' }));
    await waitFor(() => expect((install as HTMLButtonElement).disabled).toBe(false));
    expect(installed).not.toHaveBeenCalled();
    await user.click(install);
    expect(installArchive.mock.calls.map(([selected]) => selected)).toEqual([file, file]);
    await waitFor(() => expect(installed).toHaveBeenCalledWith(['charts']));
  });

  it('目录以紧凑卡片呈现完整技能集合', async () => {
    const fixture = fixtureOf([
      { name: 'slides', displayName: '演示文稿', description: '创建、生成、制作或编辑演示文稿' },
      { name: 'research', displayName: '深度研究', description: '检索、比较并汇总来源' },
    ]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    const catalog = await screen.findByRole('list', { name: '技能目录' });
    expect(catalog.querySelectorAll('[role="listitem"]')).toHaveLength(2);
    expect(catalog.querySelectorAll('.skill-card')).toHaveLength(2);
  });

  it('卡片上没有「+」与删除键；新建对话在「…」菜单顶部，点它不会误开详情', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([
      { name: 'research', displayName: '深度研究', origin: 'user', removable: true },
    ]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('深度研究');
    expect(screen.queryByRole('button', { name: '使用深度研究发起新对话' })).toBeNull();
    expect(screen.queryByRole('button', { name: '删除深度研究' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '更多操作：深度研究' }));
    const first = (await screen.findAllByRole('menuitem'))[0]!;
    await user.click(first);

    expect(fixture.call).toHaveBeenCalledWith('conversation.create', {
      prompt: '@skill{research}',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('显示描述并按名称或描述搜索，且每份技能只出现一次', async () => {
    const user = userEvent.setup();
    const fixture = fixtureOf([
      { name: 'research', displayName: '研究', description: '把模糊问题查清楚' },
      { name: 'reviewing', description: '对照清单走查' },
      { name: '手写的' },
    ]);
    const view = render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('把模糊问题查清楚');
    expect(view.container.querySelectorAll('.skill-card')).toHaveLength(3);
    await user.type(screen.getByLabelText('搜索技能'), '走查');
    expect(screen.queryByText('把模糊问题查清楚')).toBeNull();
    expect(screen.getByText('对照清单走查')).not.toBeNull();
    await user.clear(screen.getByLabelText('搜索技能'));
    await user.type(screen.getByLabelText('搜索技能'), '手写');
    expect(screen.getByText('手写的')).not.toBeNull();
  });

  it('打开已有技能时剥离 frontmatter 并渲染只读 Markdown', async () => {
    const user = userEvent.setup();
    const fixture = fixtureOf([{ name: 'research', origin: 'workspace', removable: true }]);
    fixture.callControl.mockImplementation(async (method: string) => {
      if (method === 'skill.list') {
        return [{ name: 'research', origin: 'workspace', removable: true }];
      }
      return method === 'skill.read'
        ? {
            body: '---\nname: research\ndescription: 研究\n---\n# 研究指南\n\n- 查找来源\n- 核对事实',
          }
        : {};
    });
    const view = render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('research');
    await user.click(view.container.querySelector('.skill-detail')!);
    expect(await screen.findByRole('heading', { name: '研究指南' })).not.toBeNull();
    expect(screen.getAllByRole('list').some((list) => list.textContent?.includes('查找来源'))).toBe(
      true,
    );
    expect(screen.queryByText('name: research')).toBeNull();
    expect(screen.queryByRole('textbox', { name: '技能正文' })).toBeNull();
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull();
  });

  it('详情主动作使用同一技能发起新对话', async () => {
    const user = userEvent.setup();
    const fixture = fixtureOf([{ name: 'research', displayName: '深度研究' }]);
    const view = render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('深度研究');
    await user.click(view.container.querySelector('.skill-detail')!);
    await user.click(await screen.findByRole('button', { name: '使用此技能新建对话' }));

    expect(fixture.call).toHaveBeenCalledWith('conversation.create', {
      prompt: '@skill{research}',
    });
  });

  it('只为可删除技能提供删除入口，确认对话框默认焦点在取消，确认后才调用控制面', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([
      { name: 'mapping', origin: 'user', removable: true },
      { name: 'research' },
    ]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('mapping');
    await user.click(screen.getByRole('button', { name: '更多操作：research' }));
    expect((await screen.findAllByRole('menuitem')).map((node) => node.textContent)).toHaveLength(
      2,
    );
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: '更多操作：mapping' }));
    await user.click(await screen.findByRole('menuitem', { name: /删除/u }));

    const dialog = await screen.findByRole('dialog');
    expect(fixture.callControl).not.toHaveBeenCalledWith('skill.remove', expect.anything());
    await waitFor(() => {
      expect(document.activeElement).toBe(dialog.querySelector('.ant-btn:not(.ant-btn-dangerous)'));
    });
    await user.click(dialog.querySelector('.ant-btn-dangerous')!);

    await waitFor(() => {
      expect(fixture.callControl).toHaveBeenCalledWith('skill.remove', {
        workspaceId: 'ws-1',
        name: 'mapping',
      });
    });
    await waitFor(() => expect(screen.queryByText('mapping')).toBeNull());
  });

  it('取消删除不调用控制面', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([{ name: 'mapping', origin: 'user', removable: true }]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('mapping');
    await user.click(screen.getByRole('button', { name: '更多操作：mapping' }));
    await user.click(await screen.findByRole('menuitem', { name: /删除/u }));
    const dialog = await screen.findByRole('dialog');
    await user.click(dialog.querySelector('.ant-btn:not(.ant-btn-dangerous)')!);

    expect(fixture.callControl).not.toHaveBeenCalledWith('skill.remove', expect.anything());
    expect(screen.getByText('mapping')).not.toBeNull();
  });

  /*
   * 承载本界面的外层由 ui-api 客户端收起：它把没被 `preventDefault` / `stopPropagation` 认领的
   * Esc 转成 `surface.dismiss`。这里用同一判据、排在队尾的监听代表那一路。
   */
  it('「…」菜单开着时 Esc 只收起菜单并认领，焦点回到「更多」；再按 Esc 才轮到外层', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([{ name: 'mapping', origin: 'user', removable: true }]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('mapping');
    const more = screen.getByRole('button', { name: '更多操作：mapping' });
    await user.click(more);
    await screen.findAllByRole('menuitem');

    const dismissed: string[] = [];
    const platformDismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.cancelBubble) {
        dismissed.push('outer');
      }
    };
    window.addEventListener('keydown', platformDismiss);
    try {
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryAllByRole('menuitem').filter(visible)).toEqual([]));
      expect(dismissed).toEqual([]);
      expect(document.activeElement).toBe(more);

      await user.keyboard('{Escape}');
      expect(dismissed).toEqual(['outer']);
    } finally {
      window.removeEventListener('keydown', platformDismiss);
    }
  });

  it('菜单停用后卡片进入已停用页签，启用最后一项自动回到全部并说明', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([{ name: 'mapping' }, { name: 'research' }]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('mapping');
    expect(screen.queryByRole('tab', { name: /已停用/u })).toBeNull();
    await user.click(screen.getByRole('button', { name: '更多操作：mapping' }));
    await user.click(await screen.findByRole('menuitem', { name: /停\s?用/u }));

    expect(fixture.callControl).toHaveBeenCalledWith('skill.set-enabled', {
      workspaceId: 'ws-1',
      name: 'mapping',
      enabled: false,
    });
    const disabledTab = await screen.findByRole('tab', { name: /已停用/u });
    await user.click(disabledTab);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: '更多操作：mapping' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((node) => node.textContent)).not.toContain('用此技能新建对话');
    await user.click(await screen.findByRole('menuitem', { name: /启\s?用/u }));

    await waitFor(() => expect(screen.queryByRole('tab', { name: /已停用/u })).toBeNull());
    expect(screen.getByRole('tab', { name: /全部/u }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('alert')).not.toBeNull();
  });

  it('停用写入失败时给出带下一步的错误提示，卡片保持原状态', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([{ name: 'mapping' }]);
    const original = fixture.callControl.getMockImplementation()!;
    fixture.callControl.mockImplementation(async (method, params) => {
      if (method === 'skill.set-enabled') {
        throw new Error('磁盘已满');
      }
      return original(method, params);
    });
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('mapping');
    await user.click(screen.getByRole('button', { name: '更多操作：mapping' }));
    await user.click(await screen.findByRole('menuitem', { name: /停\s?用/u }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('磁盘已满');
    expect(screen.queryByRole('tab', { name: /已停用/u })).toBeNull();
  });

  it('状态文档读取失败时顶部提示，目录仍然显示', async () => {
    const fixture = fixtureOf([{ name: 'mapping' }], true);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    expect(await screen.findByText('mapping')).not.toBeNull();
    expect(await screen.findByRole('alert')).not.toBeNull();
  });

  it('详情页脚是第二入口：停用后主按钮换成启用，可删除时带删除', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([
      { name: 'mapping', origin: 'user', removable: true },
      { name: 'research' },
    ]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('mapping');
    await user.click(screen.getByRole('button', { name: '查看research' }));
    let detail = await screen.findByRole('dialog');
    expect(within(detail).queryByRole('button', { name: /删\s?除/u })).toBeNull();
    await user.click(within(detail).getByRole('button', { name: /停\s?用/u }));
    await waitFor(() =>
      expect(within(detail).queryByRole('button', { name: /停\s?用/u })).toBeNull(),
    );
    expect(within(detail).queryByRole('button', { name: '使用此技能新建对话' })).toBeNull();
    await user.click(within(detail).getByRole('button', { name: /启\s?用/u }));
    await waitFor(() =>
      expect(within(detail).getByRole('button', { name: '使用此技能新建对话' })).not.toBeNull(),
    );
    await user.click(within(detail).getByRole('button', { name: /关闭|close/iu }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: '查看mapping' }));
    detail = await screen.findByRole('dialog');
    await user.click(within(detail).getByRole('button', { name: /删\s?除/u }));
    const confirm = (await screen.findAllByRole('dialog')).at(-1)!;
    await user.click(confirm.querySelector('.ant-btn-dangerous')!);
    await waitFor(() => {
      expect(fixture.callControl).toHaveBeenCalledWith('skill.remove', {
        workspaceId: 'ws-1',
        name: 'mapping',
      });
    });
  });

  it('删除入口的可访问名称不以省略号结尾：详情页脚与「…」菜单一致，确认仍然出现', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([{ name: 'mapping', origin: 'user', removable: true }]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await screen.findByText('mapping');
    await user.click(screen.getByRole('button', { name: '更多操作：mapping' }));
    const item = await screen.findByRole('menuitem', { name: /删除/u });
    expect(item.textContent ?? '').not.toMatch(/(…|\.{3})\s*$/u);
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: '查看mapping' }));
    const detail = await screen.findByRole('dialog');
    const remove = within(detail).getByRole('button', { name: /删\s?除/u });
    expect(remove.textContent ?? '').not.toMatch(/(…|\.{3})\s*$/u);
    await user.click(remove);
    expect(fixture.callControl).not.toHaveBeenCalledWith('skill.remove', expect.anything());
    expect((await screen.findAllByRole('dialog')).length).toBe(2);
  });

  it('同名压缩包必须明确允许覆盖后才安装', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const fixture = fixtureOf([{ name: 'charts' }]);
    render(<SkillCatalog client={fixture.client} listing={listing} />);

    await user.click(await screen.findByRole('button', { name: '安装技能' }));
    const input = document.querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    const file = new File(['abc'], 'charts.zip');
    Object.defineProperty(file, 'slice', {
      value: () => ({ arrayBuffer: async () => Uint8Array.from([97, 98, 99]).buffer }),
    });
    fireEvent.change(input!, { target: { files: [file] } });
    const install = document.querySelector('.ant-modal-footer .ant-btn-primary') as HTMLElement;
    expect(install.getAttribute('disabled')).not.toBeNull();
    await user.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(install.getAttribute('disabled')).toBeNull());
    await user.click(install);

    await waitFor(() => {
      expect(fixture.callControl).toHaveBeenCalledWith('skill.archive-upload.begin', {
        name: 'charts.zip',
        size: 3,
        force: true,
      });
    });
  });
});
