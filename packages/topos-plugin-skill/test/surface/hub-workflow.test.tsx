// @vitest-environment jsdom
import { HubSourceManager, type HubSourcesReply } from '@/surface/HubSourceManager.js';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext, openWorkspaceContext } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { handleSkillControl } from '@/control.js';
import { HubCatalog } from '@/surface/HubCatalog.js';
import type { LibraryCall } from '@/surface/library-client.js';
import { makeZip } from '@test/support/archive.js';

afterEach(cleanup);
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }),
});
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = Observer;
const computed = window.getComputedStyle.bind(window);
window.getComputedStyle = (element) => computed(element);

it('从公开来源卡片阅读包后安装，再从同一作用域卸载真实副本', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-hub-surface-'));
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const body =
    '---\nname: guide\ndescription: complete guide\n---\n# Guide\n\n![外部图片](https://localhost/tracking.png)\n';
  const archive = makeZip([{ name: 'SKILL.md', contents: body }]);
  const item = {
    slug: 'guide',
    displayName: '测试方法',
    summary: '完整方法说明',
    version: '1.0.0',
  };
  const context: PluginControlContext = {
    home,
    runtime,
    userId: 'u1',
    network: {
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname.endsWith('/download')) {
          return { status: 200, headers: {}, bytes: archive };
        }
        let value: unknown = { items: [item] };
        if (url.pathname === '/api/skills') {
          value = { code: 0, data: { skills: [item], total: 1 } };
        } else if (url.pathname.endsWith('/categories')) {
          value = { categories: [], items: [] };
        } else if (url.pathname.endsWith('/versions')) {
          value = { versions: [{ version: '1.0.0' }] };
        } else if (url.pathname.includes('/skills/')) {
          value = { skill: item };
        }
        return { status: 200, headers: {}, bytes: Buffer.from(JSON.stringify(value)) };
      },
    },
    workspace: {
      contextOf: async () => workspace,
      rootOf: async () => workspace.scope.root,
      deleteFile: async () => undefined,
      renameFile: async () => '',
    },
  };
  const calls = vi.fn();
  const call: LibraryCall = async function <T>(
    method: string,
    params: Record<string, unknown> = {},
  ) {
    calls(method, params);
    return (await handleSkillControl(context, method, params)) as T;
  };
  const client = {
    call: vi.fn(async () => ({})),
    callControl: call,
  } as unknown as PluginSurfaceClient;
  const locals = () =>
    call<{ items: { name: string }[] }>('skill.hub.installed', { scope: 'user' });
  const view = render(
    <SurfaceConfigProvider scheme="light">
      <HubCatalog
        sourceFilter="all"
        onSourceFilter={() => undefined}
        call={call}
        client={client}
        query=""
        scope="user"
        workspaceId="w1"
        onChanged={() => undefined}
      />
    </SurfaceConfigProvider>,
  );
  try {
    const open = async () => {
      const region = await screen.findByRole('region', { name: 'ClawHub' });
      fireEvent.click(await within(region).findByRole('button', { name: /测试方法/u }));
      return screen.findByRole('dialog');
    };
    let dialog = await open();
    const install = await within(dialog).findByRole('button', { name: '确认安装' });
    expect((await locals()).items).toHaveLength(0);
    expect(calls).toHaveBeenCalledWith('skill.hub.detail', {
      sourceId: 'clawhub',
      slug: 'guide',
      owner: undefined,
    });
    // 公开正文不能通过图片绕过宿主网络端口发出请求。
    expect(dialog.querySelector('img')).toBeNull();
    fireEvent.click(install);
    await waitFor(async () => expect((await locals()).items).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const read = await call<{ body: string }>('skill.read', { workspaceId: 'w1', name: 'guide' });
    expect(read.body).toBe(body);
    dialog = await open();
    fireEvent.click(await within(dialog).findByRole('button', { name: '卸载' }));
    // 组件库在测试环境复用标题标识；按当前确认框的操作定位，不依赖重复标识。
    const cancel = await screen.findByRole('button', { name: '取消' });
    const confirmation = cancel.closest('[role=dialog]') as HTMLElement;
    fireEvent.click(within(confirmation).getByRole('button', { name: '卸载' }));
    await waitFor(async () => expect((await locals()).items).toHaveLength(0));
  } finally {
    view.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    workspace.dispose();
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('新增来源必须取得平台授权，取消授权不保存来源', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-source-surface-'));
  const runtime = createProcessContext({ home });
  const context: PluginControlContext = { home, runtime, userId: 'u1' };
  const call: LibraryCall = async function <T>(
    method: string,
    params: Record<string, unknown> = {},
  ) {
    return (await handleSkillControl(context, method, params)) as T;
  };
  const settings = await call<HubSourcesReply>('skill.hub.sources');
  const authorize = vi
    .fn()
    .mockResolvedValueOnce({ authorized: false })
    .mockResolvedValueOnce({ authorized: true });
  const client = { call: authorize } as unknown as PluginSurfaceClient;
  const view = render(
    <SurfaceConfigProvider scheme="dark">
      <HubSourceManager
        settings={settings}
        client={client}
        call={call}
        onClose={() => undefined}
        onSaved={() => undefined}
      />
    </SurfaceConfigProvider>,
  );
  try {
    fireEvent.click(screen.getByRole('button', { name: '添加来源' }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '内部来源' } });
    fireEvent.change(screen.getByLabelText('基础地址'), { target: { value: 'https://localhost' } });
    fireEvent.click(screen.getByRole('button', { name: '保存来源' }));
    await waitFor(() => expect(authorize).toHaveBeenCalledTimes(1));
    expect((await call<HubSourcesReply>('skill.hub.sources')).sources).toHaveLength(2);
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '保存来源' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: '保存来源' }));
    await waitFor(async () =>
      expect((await call<HubSourcesReply>('skill.hub.sources')).sources).toHaveLength(3),
    );
    expect(authorize).toHaveBeenLastCalledWith('network.authorize', { host: 'localhost' });
  } finally {
    view.unmount();
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('页面来源分段配合唯一分类筛选，不把某来源分类发送到其他来源', async () => {
  const { useState } = await import('react');
  const sources = ['a', 'b'].map((id) => ({
    id,
    name: `来源 ${id}`,
    kind: 'clawhub-compatible',
    baseUrl: 'https://localhost',
    enabled: true,
  }));
  const mock = vi.fn(async (method: string) => {
    if (method === 'skill.hub.sources') {
      return { sources };
    }
    if (method === 'skill.hub.categories') {
      return { categories: [{ id: 'research', label: '研究' }] };
    }
    return { items: [], next: null };
  });
  function Catalog() {
    const [source, setSource] = useState('all');
    return (
      <HubCatalog
        sourceFilter={source}
        onSourceFilter={setSource}
        call={mock as LibraryCall}
        client={{ call: vi.fn() } as unknown as PluginSurfaceClient}
        query=""
        scope="user"
        workspaceId="w1"
        onChanged={vi.fn()}
      />
    );
  }
  render(<Catalog />);
  fireEvent.click(await screen.findByRole('radio', { name: '来源 a' }));
  const category = screen.getByRole('combobox', { name: '技能分类' });
  expect(screen.getAllByRole('combobox')).toHaveLength(2);
  fireEvent.mouseDown(category);
  fireEvent.click(await screen.findByText('研究', { selector: '.ant-select-item-option-content' }));
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(
      'skill.hub.list',
      expect.objectContaining({ sourceId: 'a', category: 'research' }),
    ),
  );
  expect(mock).not.toHaveBeenCalledWith(
    'skill.hub.list',
    expect.objectContaining({ sourceId: 'b', category: 'research' }),
  );
});
