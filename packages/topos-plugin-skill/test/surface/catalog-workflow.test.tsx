// @vitest-environment jsdom
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext, openWorkspaceContext } from '@topos/core';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { handleSkillControl } from '@/control.js';
import { SkillCatalogPage } from '@/surface/SkillCatalogPage.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';

afterEach(cleanup);
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn(() => ({
    matches: false,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })),
});
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = Observer;
const computedStyle = window.getComputedStyle.bind(window);
window.getComputedStyle = (element) => computedStyle(element);

it('真实路由贯穿公开读取、副本安装、原文编辑与持久化，不修改公开来源', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 's4-route-'));
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'review', workspaceId: 'w1' });
  const calls: string[] = [];
  const pending = new Set<Promise<unknown>>();
  let copied!: () => void;
  const copyFinished = new Promise<void>((resolve) => {
    copied = resolve;
  });
  let local: Record<string, unknown> | undefined;
  const client = {
    call: vi.fn(async () => ({})),
    callControl: async (method: string, params: Record<string, unknown> = {}) => {
      calls.push(method);
      const request = handleSkillControl(
        {
          home,
          runtime,
          userId: 'review',
          workspace: {
            rootOf: async () => workspace.scope.root,
            contextOf: async () => workspace,
            deleteFile: async () => undefined,
            renameFile: async () => '',
          },
        },
        method,
        params,
      );
      pending.add(request);
      let reply: unknown;
      try {
        reply = await request;
      } finally {
        pending.delete(request);
      }
      if (method === 'skill.copy.create') {
        local = (reply as { resource: Record<string, unknown> }).resource;
        copied();
      }
      return reply;
    },
  } as unknown as PluginSurfaceClient;
  const view = render(
    <SurfaceConfigProvider scheme="light" button={{ autoInsertSpace: false }}>
      <SkillCatalogPage
        client={client}
        listing={{ currentWorkspaceId: 'w1', workspaces: [{ id: 'w1', name: '工作区' }] }}
      />
    </SurfaceConfigProvider>,
  );
  try {
    await waitFor(() =>
      expect(view.container.querySelectorAll('.skill-resource-card')).toHaveLength(1),
    );
    fireEvent.click(view.container.querySelector('.skill-resource-card')!);
    await screen.findByRole('button', { name: '创建本地副本' });
    fireEvent.click(screen.getByRole('button', { name: '创建本地副本' }));
    fireEvent.change(screen.getByRole('textbox', { name: '副本名称' }), {
      target: { value: '独立副本' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '创建副本' }));
      await copyFinished;
    });
    // 复制回执先于新阅读器的磁盘读取；等待真实在途 RPC，不把默认一秒当作读取性能要求。
    await act(async () => {
      await Promise.all([...pending]);
    });
    const edit = await screen.findByRole('button', { name: '编辑主正文' });
    fireEvent.click(edit);
    const textarea = screen.getByRole('textbox', { name: '主正文原文' });
    fireEvent.change(textarea, { target: { value: '# changed\n\n独立内容' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: '主正文原文' })).toBeNull());
    const persisted = (await client.callControl('skill.document.read', { resource: local })) as {
      body: string;
    };
    expect(persisted.body).toBe('# changed\n\n独立内容');
    expect(calls).toContain('skill.reader.put');
    const published = (await client.callControl('skill.catalog.list')) as {
      items: { resource: Record<string, unknown> }[];
    };
    const original = (await client.callControl('skill.document.read', {
      resource: published.items[0]!.resource,
    })) as { body: string };
    expect(original.body).not.toBe(persisted.body);
    await act(async () => view.unmount());
  } finally {
    cleanup();
    while (pending.size > 0) {
      await Promise.allSettled([...pending]);
    }
    workspace.dispose();
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
