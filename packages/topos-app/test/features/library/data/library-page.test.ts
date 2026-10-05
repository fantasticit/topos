/**
 * **一页产物：行 + 宿主按上限没回的件数。**
 *
 * 上限落在宿主那一侧（`library.search-all` 的 `limit`），因此线上回的是信封而不是
 * 裸数组。这一层要守住两件事：信封读得对，以及**老 sidecar 的裸数组仍然读得动**——
 * 版本错配不该让整页塌掉，代价至多是没有那句降级交代。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  SESSION_LIBRARY_LIMIT,
  loadAllArtifacts,
} from '@/features/library/data/library-commands.js';
import { asLibraryPage } from '@/features/library/data/library-parse.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const ROW = {
  id: 'a1',
  name: '报告.md',
  kind: 'document',
  status: 'available',
  bytes: 12,
  createdAt: 1,
  mediaType: 'text/markdown',
  sessionId: 's1',
};

describe('线上那份东西 → 一页产物', () => {
  it('信封里的总数减去行数就是没回的件数', () => {
    const page = asLibraryPage({ items: [ROW], total: 61_094 });

    expect(page.rows).toHaveLength(1);
    expect(page.omitted).toBe(61_093);
  });

  it('没截断时没回的件数是 0——那一刻界面上不该出现任何降级交代', () => {
    const page = asLibraryPage({ items: [ROW], total: 1 });

    expect(page.omitted).toBe(0);
  });

  it('老 sidecar 的裸数组照读，且当成"这份是全的"', () => {
    const page = asLibraryPage([ROW]);

    expect(page.rows.map((row) => row.id)).toEqual(['a1']);
    expect(page.omitted).toBe(0);
  });

  it('总数比行数还小时夹到 0：负数会被原样印在屏幕上', () => {
    const page = asLibraryPage({ items: [ROW, { ...ROW, id: 'a2' }], total: 1 });

    expect(page.omitted).toBe(0);
  });
});

describe('按会话那一问带着上限', () => {
  it('上限进了线上参数——不带的话宿主照旧答出几万行', async () => {
    const calls: { method: string; params?: Record<string, unknown> }[] = [];
    const bridge = {
      call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
        calls.push(params === undefined ? { method } : { method, params });
        if (method === 'plugin.list') {
          return [{ id: 'fixture.artifact', controls: ['library.search-all'] }];
        }
        return { items: [], total: 0 };
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never as HostBridge;

    await loadAllArtifacts(bridge, { sessionId: 's1', limit: SESSION_LIBRARY_LIMIT });

    expect(calls).toEqual([
      { method: 'plugin.list' },
      {
        method: 'plugin.call',
        params: {
          pluginId: 'fixture.artifact',
          method: 'library.search-all',
          params: { sessionId: 's1', limit: SESSION_LIBRARY_LIMIT },
        },
      },
    ]);
  });
});
