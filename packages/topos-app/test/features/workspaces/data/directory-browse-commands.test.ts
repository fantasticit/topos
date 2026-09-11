/**
 * `path.browse` 的解析这一层。
 *
 * **半份记录不许进选择器**：认不出来的那一行整条丢掉，而"当前站在哪儿"说不出来时
 * 整次调用失败——补一个空串会让对话框停在一个既走不上去也走不下去的状态上，
 * 而屏幕上没有一处说得出为什么。
 */
import { describe, expect, it, vi } from 'vitest';

import { browseDirectories } from '@/features/workspaces/data/directory-browse-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function bridgeOf(reply: unknown, calls: { method: string; params?: unknown }[] = []): HostBridge {
  return {
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      calls.push({ method, params });
      return reply;
    }),
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: new Promise<void>(() => undefined),
  };
}

describe('问宿主要一层目录', () => {
  it('不指名目录时不交路径——起点由宿主自己算', async () => {
    const calls: { method: string; params?: unknown }[] = [];
    await browseDirectories(bridgeOf({ path: '/home/me', directories: [] }, calls), undefined);

    expect(calls).toEqual([{ method: 'path.browse', params: {} }]);
  });

  it('指名目录时原样交上去', async () => {
    const calls: { method: string; params?: unknown }[] = [];
    await browseDirectories(
      bridgeOf({ path: '/home/me/项目', directories: [] }, calls),
      '/home/me/项目',
    );

    expect(calls).toEqual([{ method: 'path.browse', params: { path: '/home/me/项目' } }]);
  });

  it('缺名字或缺路径的行整条丢掉，不补默认值', async () => {
    const listing = await browseDirectories(
      bridgeOf({
        path: '/home/me',
        parent: '/home',
        directories: [
          { name: '项目', path: '/home/me/项目' },
          { name: '没有路径' },
          { path: '/home/me/没有名字' },
          '不是对象',
        ],
      }),
      undefined,
    );

    expect(listing.directories).toEqual([{ name: '项目', path: '/home/me/项目' }]);
    expect(listing.parent).toBe('/home');
  });

  it('宿主说不出当前位置时整次失败，不吞成一份空清单', async () => {
    await expect(
      browseDirectories(bridgeOf({ directories: [] }), undefined),
    ).rejects.toBeInstanceOf(Error);
    await expect(browseDirectories(bridgeOf(null), undefined)).rejects.toBeInstanceOf(Error);
  });

  it('没有上一级时是 null，不是空串', async () => {
    const listing = await browseDirectories(
      bridgeOf({ path: '/home/me', parent: '', directories: [], truncated: true, hidden: 3 }),
      undefined,
    );

    expect(listing.parent).toBeNull();
    expect(listing.truncated).toBe(true);
    expect(listing.hidden).toBe(3);
  });
});
