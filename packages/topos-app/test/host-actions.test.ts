/**
 * **一次改动之后，界面上那份清单要跟着变。**
 *
 * 开关一个插件、保存一份技能，如果只发出去不重问一次，用户看到的仍是改之前的那份：
 * 他会以为没生效，于是再点一次。因此这一层（把宿主能力接到当前工作区上的那一层）
 * 的职责就两条：**每一问带上当前工作区**，**每一次写完重新拉一次受影响的清单**。
 */
import { describe, expect, it, vi } from 'vitest';

import { createHostActions } from '@/host-actions.js';
import type { HostBridge } from '@/host-bridge.js';
import type { LiveAction } from '@/live-state.js';

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> }>;
} {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  return {
    calls,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      calls.push(params === undefined ? { method } : { method, params });
      const reply = rows[method];
      if (reply instanceof Error) {
        throw reply;
      }
      return reply ?? [];
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('把宿主能力接到当前工作区上', () => {
  it('按类型检索产物走 library.search-all，结果灌进资料库', async () => {
    const row = {
      id: 'pic',
      name: '图.png',
      kind: 'image',
      status: 'available',
      bytes: 8,
      createdAt: 1,
      mediaType: 'image/png',
      sessionId: 's1',
    };
    const bridge = fakeBridge({ 'library.search-all': [row] });
    const actions: LiveAction[] = [];

    await createHostActions(bridge, 'w1', (action) => actions.push(action)).searchArtifacts(
      'image',
    );

    expect([bridge.calls, actions]).toEqual([
      [{ method: 'library.search-all', params: { kind: 'image' } }],
      [{ type: 'hydrate', library: [row] }],
    ]);
  });

  it('问产物详情时带上当前工作区', async () => {
    const bridge = fakeBridge({
      'library.explain': { lookup: { kind: 'missing', id: 'a1' }, explanation: '没有。' },
    });

    await createHostActions(bridge, 'w1', () => undefined).explainArtifact('a1');

    expect(bridge.calls[0]?.params).toEqual({ id: 'a1', workspaceId: 'w1' });
  });

  it('读资产正文时带上当前工作区', async () => {
    const bridge = fakeBridge({ 'skill.read': { name: 'research', body: '# 技能' } });

    await createHostActions(bridge, 'w1', () => undefined).readAsset('skill', 'research');

    expect(bridge.calls[0]?.params).toEqual({ name: 'research', workspaceId: 'w1' });
  });

  it('开关插件之后重新拉一次插件表', async () => {
    const bridge = fakeBridge({
      'plugin.enable': { id: '@topos/demo', enabled: true },
      'plugin.list': [{ id: '@topos/demo', enabled: true }],
    });
    const actions: LiveAction[] = [];

    await createHostActions(bridge, 'w1', (action) => actions.push(action)).setPluginEnabled(
      '@topos/demo',
      true,
    );

    expect([bridge.calls.map((one) => one.method), actions]).toEqual([
      ['plugin.enable', 'plugin.list'],
      [{ type: 'hydrate', plugins: [{ id: '@topos/demo', enabled: true }] }],
    ]);
  });

  it('开关没成功就不去刷新——那只会用一份没变的清单盖掉现状', async () => {
    const bridge = fakeBridge({ 'plugin.enable': new Error('插件不存在') });

    await createHostActions(bridge, 'w1', () => undefined).setPluginEnabled('@topos/demo', true);

    expect(bridge.calls.map((one) => one.method)).toEqual(['plugin.enable']);
  });

  it('保存资产之后重新拉一次资产清单——新建的那份得出现在界面上', async () => {
    const bridge = fakeBridge({
      'skill.write': { name: '新技能' },
      'skill.list': [{ name: '新技能', description: '刚建的' }],
      'expert.list': [],
      'workflow.list': [],
    });
    const actions: LiveAction[] = [];

    await createHostActions(bridge, 'w1', (action) => actions.push(action)).writeAsset(
      'skill',
      '新技能',
      '# 正文',
    );

    expect([
      bridge.calls.map((one) => one.method),
      actions.flatMap((one) => (one.type === 'hydrate' ? [one.skills] : [])),
    ]).toEqual([
      ['skill.write', 'skill.list', 'expert.list', 'workflow.list'],
      [[{ name: '新技能', description: '刚建的' }]],
    ]);
  });

  it('写失败时不去刷新，也把话说出来', async () => {
    const bridge = fakeBridge({ 'skill.write': new Error('写不进去') });
    const actions: LiveAction[] = [];

    const ok = await createHostActions(bridge, 'w1', (action) => actions.push(action)).writeAsset(
      'skill',
      'research',
      '# 正文',
    );

    expect([ok, bridge.calls.map((one) => one.method), actions.map((one) => one.type)]).toEqual([
      false,
      ['skill.write'],
      ['error'],
    ]);
  });
});
