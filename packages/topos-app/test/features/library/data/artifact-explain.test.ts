/**
 * **「已清理」与「不存在」必须能被说出来。**
 *
 * 资料库里看得见已清理的产物（那是墓碑，是一条信息不是一条错误），而界面此前
 * 说不出"东西去哪了"：点一个已清理的产物什么都不发生。宿主上的 `library.explain`
 * 与 core 的 `explainLookup` 正是为回答这个问题写的，界面从没调过它。
 *
 * 三种结局（available / cleaned / missing）**必须分得开**：后续处置完全不同——
 * 可用的能取回，已清理的只剩元数据，不存在的说明标识本身就错了。
 */
import { describe, expect, it, vi } from 'vitest';

import { explainArtifact } from '@/features/library/data/library-explain.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function fakeBridge(reply: unknown): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> }>;
} {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  return {
    calls,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      calls.push(params === undefined ? { method } : { method, params });
      if (method === 'plugin.list') {
        return [{ id: 'fixture.artifact', controls: ['library.explain'] }];
      }
      return reply;
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

const ENTRY = {
  artifact: { id: 'a1', name: '报告.md', mediaType: 'text/markdown', bytes: 12, createdAt: 1 },
  status: 'available',
};

describe('产物详情', () => {
  it('走 library.explain，并带上产物标识', async () => {
    const bridge = fakeBridge({
      lookup: { kind: 'available', entry: ENTRY },
      explanation: '可用。',
    });

    await explainArtifact(bridge, 'a1');

    expect(bridge.calls).toEqual([
      { method: 'plugin.list' },
      {
        method: 'plugin.call',
        params: {
          pluginId: 'fixture.artifact',
          method: 'library.explain',
          params: { id: 'a1' },
        },
      },
    ]);
  });

  it('带工作区标识时一起问过去——问的是哪个空间要自己说清', async () => {
    const bridge = fakeBridge({
      lookup: { kind: 'available', entry: ENTRY },
      explanation: '可用。',
    });

    await explainArtifact(bridge, 'a1', 'w1');

    expect(bridge.calls[1]?.params).toMatchObject({
      method: 'library.explain',
      params: { id: 'a1', workspaceId: 'w1' },
    });
  });

  it('可用：结局与说法一并带回来', async () => {
    const bridge = fakeBridge({
      lookup: { kind: 'available', entry: ENTRY },
      explanation: '可用。',
    });

    const explained = await explainArtifact(bridge, 'a1');

    expect(explained).toEqual({ id: 'a1', kind: 'available', name: '报告.md', text: '可用。' });
  });

  it('已清理：仍带着元数据里的名字——用户认的是名字，不是标识', async () => {
    const bridge = fakeBridge({
      lookup: { kind: 'cleaned', entry: { ...ENTRY, status: 'cleaned' } },
      explanation: '已过期清理。',
    });

    const explained = await explainArtifact(bridge, 'a1');

    expect(explained).toEqual({ id: 'a1', kind: 'cleaned', name: '报告.md', text: '已过期清理。' });
  });

  it('不存在：没有元数据可带，只有一句解释', async () => {
    const bridge = fakeBridge({
      lookup: { kind: 'missing', id: 'a9' },
      explanation: '从未出现过。',
    });

    const explained = await explainArtifact(bridge, 'a9');

    expect(explained).toEqual({ id: 'a9', kind: 'missing', text: '从未出现过。' });
  });

  it('宿主还不认这个方法时给不出解释，而不是让整页崩掉', async () => {
    const bridge = {
      call: vi.fn(async (method: string) => {
        if (method === 'plugin.list') {
          return [{ id: 'fixture.artifact', controls: ['library.explain'] }];
        }
        throw new Error('未知方法 library.explain');
      }),
      attach: vi.fn(),
      detach: vi.fn(),
    } as never as HostBridge;

    await expect(explainArtifact(bridge, 'a1')).resolves.toBeUndefined();
  });

  /*
   * 结局读不出来时**不编一个**：把它当成 missing 会告诉用户"这东西从来没有过"，
   * 而事实只是这一问没答上来——那比不说话更坏。
   */
  it('结局字段不认识时不硬凑一个结局', async () => {
    const bridge = fakeBridge({ lookup: { kind: '什么' }, explanation: '？' });

    const explained = await explainArtifact(bridge, 'a1');

    expect(explained).toBeUndefined();
  });
});
