/**
 * **一次改动之后，界面上那份清单要跟着变。**
 *
 * 开关一个插件、保存一份技能，如果只发出去不重问一次，用户看到的仍是改之前的那份：
 * 他会以为没生效，于是再点一次。因此这一层（把宿主能力接到当前工作区上的那一层）
 * 的职责就两条：**每一问带上当前工作区**，**每一次写完重新拉一次受影响的清单**。
 */
import { describe, expect, it, vi } from 'vitest';

import { createHostActions } from '@/app/composition/host-actions.js';
import type { LiveAction } from '@/app/composition/live-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> }>;
} {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  return {
    calls,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      calls.push(params === undefined ? { method } : { method, params });
      if (method === 'plugin.list') {
        return [{ id: 'fixture-skill', controls: ['skill.list', 'skill.read', 'skill.write'] }];
      }
      const target =
        method === 'plugin.call' && typeof params?.method === 'string' ? params.method : method;
      const reply = rows[target];
      if (reply instanceof Error) {
        throw reply;
      }
      return reply ?? [];
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

import { LIBRARY_PAGE_LIMIT } from '@/features/library/data/library-commands.js';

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

    /*
     * **上限也带过去。** 不带的话这一档会照旧答出几万行（实测 61,162 条 / 40 MB），
     * 而屏幕上那句「共 N 份，此处显示最近 M 份」是靠回来的总数说的。
     */
    expect([bridge.calls, actions]).toEqual([
      [{ method: 'library.search-all', params: { limit: LIBRARY_PAGE_LIMIT, kind: 'image' } }],
      [{ type: 'hydrate', library: [row], libraryOmitted: 0 }],
    ]);
  });

  it('问产物详情时，行上说不出出处才落到当前工作区', async () => {
    const bridge = fakeBridge({
      'library.explain': { lookup: { kind: 'missing', id: 'a1' }, explanation: '没有。' },
    });

    await createHostActions(bridge, 'w1', () => undefined).explainArtifact('a1', undefined);

    expect(bridge.calls[0]?.params).toEqual({ id: 'a1', workspaceId: 'w1' });
  });

  /*
   * **别处那一件按它自己的出处问。** 落到当前工作区的那一档是降级，不是缺省：
   * 拿 `w1` 的资料库去查 `w2` 的产物标识只会答"查不到"，而界面上表现为点了没反应。
   */
  it('产物来自别的工作区时，按它自己的出处问，不按当前这个', async () => {
    const bridge = fakeBridge({
      'library.explain': { lookup: { kind: 'missing', id: 'a1' }, explanation: '没有。' },
    });

    await createHostActions(bridge, 'w1', () => undefined).explainArtifact('a1', 'w2');

    expect(bridge.calls[0]?.params).toEqual({ id: 'a1', workspaceId: 'w2' });
  });

  it('读资产正文时带上当前工作区', async () => {
    const bridge = fakeBridge({ 'skill.read': { name: 'research', body: '# 技能' } });

    await createHostActions(bridge, 'w1', () => undefined).readAsset('skill', 'research');

    expect(bridge.calls.find((one) => one.method === 'plugin.call')?.params).toMatchObject({
      method: 'skill.read',
      params: { name: 'research', workspaceId: 'w1' },
    });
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

    expect(
      bridge.calls.flatMap((one) =>
        one.method === 'plugin.call' && typeof one.params?.method === 'string'
          ? [one.params.method]
          : [],
      ),
    ).toEqual(['skill.write', 'skill.list']);
    expect(bridge.calls.some((one) => one.method.startsWith('skill.'))).toBe(false);
    expect(actions.flatMap((one) => (one.type === 'hydrate' ? [one.skills] : []))).toEqual([
      [{ name: '新技能', description: '刚建的' }],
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
      ['plugin.list', 'plugin.call'],
      ['error'],
    ]);
  });
});
