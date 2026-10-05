/**
 * **桌面端的资料库也要能看所有工作空间。**
 *
 * 与命令行的 `topos library --all`、宿主的 `library.search-all` 是**同一个能力**。
 * 只有一端做得到的话，用户在另一端会以为东西丢了——而它明明还在盘上。
 *
 * 跨空间那一档带着出处（`workspaceId`）：总览里两个同名文件，不带就没有任何办法分辨。
 */
import { describe, expect, it, vi } from 'vitest';

import { loadWorkspaceScope } from '@/app/composition/host-commands.js';
import { loadAllArtifacts } from '@/features/library/data/library-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function fakeBridge(rows: unknown): HostBridge & { readonly calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    call: vi.fn(async (method: string) => {
      calls.push(method);
      if (method === 'plugin.list') {
        return [{ id: 'fixture.artifact', controls: ['library.search-all'] }];
      }
      return rows;
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

const ROW = {
  id: 'a1',
  name: '报告.md',
  kind: 'document',
  status: 'available',
  bytes: 12,
  createdAt: 1,
  mediaType: 'text/markdown',
  sessionId: 's1',
  runId: 'r1',
  workspaceId: 'w1',
};

describe('跨工作空间的资料库', () => {
  it('走 library.search-all——那是宿主上跨空间的那一档', async () => {
    const bridge = fakeBridge([ROW]);

    await loadAllArtifacts(bridge);

    expect(bridge.calls).toEqual(['plugin.list', 'plugin.call']);
  });

  it('给了类型就把 kind 带给宿主——切筛选不能只在本地滤一份过期快照', async () => {
    const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const bridge = {
      call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
        calls.push(params === undefined ? { method } : { method, params });
        if (method === 'plugin.list') {
          return [{ id: 'fixture.artifact', controls: ['library.search-all'] }];
        }
        return [];
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never;

    await loadAllArtifacts(bridge, { kind: 'image' });

    expect(calls).toEqual([
      { method: 'plugin.list' },
      {
        method: 'plugin.call',
        params: {
          pluginId: 'fixture.artifact',
          method: 'library.search-all',
          params: { kind: 'image' },
        },
      },
    ]);
  });

  it('每行带着出处——总览里同名文件得分得清', async () => {
    const bridge = fakeBridge([ROW, { ...ROW, id: 'a2', workspaceId: 'w2' }]);

    const page = await loadAllArtifacts(bridge);

    expect(page.rows.map((one) => one.workspaceId)).toEqual(['w1', 'w2']);
    expect(page.rows.map((one) => one.runId)).toEqual(['r1', 'r1']);
  });

  it('缺字段的行整条丢掉，不是拿默认值顶上——一条坏数据不该冒充一件产物', async () => {
    const bridge = fakeBridge([{ name: '没有 id' }, ROW]);

    const page = await loadAllArtifacts(bridge);

    expect(page.rows.map((one) => one.id)).toEqual(['a1']);
  });

  it('hydrate 工作区不调用 library.search 覆盖总表', async () => {
    const calls: string[] = [];
    const bridge = {
      call: vi.fn(async (method: string) => {
        calls.push(method);
        if (method === 'plugin.list') {
          return [{ id: 'fixture.artifact', controls: ['library.search-all'] }];
        }
        if (method === 'plugin.call') {
          return [ROW];
        }
        return method.endsWith('.list') ? [] : {};
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never;
    await loadWorkspaceScope(bridge, 'w1', () => undefined);
    await loadAllArtifacts(bridge);
    expect(calls.filter((method) => method === 'library.search')).toEqual([]);
    expect(calls).toContain('plugin.call');
  });

  it('宿主还不认这个方法时给空表，不是让整页崩掉', async () => {
    const bridge = {
      call: vi.fn(async (method: string) => {
        if (method === 'plugin.list') {
          return [{ id: 'fixture.artifact', controls: ['library.search-all'] }];
        }
        throw new Error('未知方法 library.search-all');
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never as HostBridge;

    await expect(loadAllArtifacts(bridge)).resolves.toEqual({ rows: [], omitted: 0 });
  });
});
