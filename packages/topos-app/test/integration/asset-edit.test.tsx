/**
 * **在界面上看正文、改正文。**
 *
 * 宿主一直有 `skill.read` / `skill.write` / `expert.read` / `expert.write`，界面一个
 * 都没调过：点开一个技能看它写了什么都做不到，更别说改。
 *
 * 一条必须在界面上说清的语义：技能与专家是**三层叠加**的（包自带 → 用户级
 * `~/.topos/skills` → 工作区级），而 `write` **只写进工作区那一层**。也就是说编辑一份
 * 内置技能 = 在当前工作区里建一份同名的覆盖它。不说清的话，用户以为自己改的是
 * 全局那份，换个工作区回头发现改动"没了"。
 */
import { describe, expect, it, vi } from 'vitest';

import { readAsset, writeAsset } from '@/features/skill-catalog/data/asset-commands.js';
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
        return [{ id: 'fixture-skill', controls: ['skill.read', 'skill.write'] }];
      }
      const target =
        method === 'plugin.call' && typeof params?.method === 'string' ? params.method : method;
      const reply = rows[target];
      if (reply instanceof Error) {
        throw reply;
      }
      return reply ?? {};
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('资产正文的读写（取数一侧）', () => {
  it('读技能走插件控制面，读专家仍走宿主资产 RPC', async () => {
    const bridge = fakeBridge({
      'skill.read': { name: 'research', body: '# 技能' },
      'expert.read': { name: 'researcher', body: '# 专家' },
    });

    await readAsset(bridge, 'skill', 'research', 'w1');
    await readAsset(bridge, 'expert', 'researcher', 'w1');

    expect(bridge.calls).toEqual([
      { method: 'plugin.list' },
      {
        method: 'plugin.call',
        params: {
          pluginId: 'fixture-skill',
          method: 'skill.read',
          params: { name: 'research', workspaceId: 'w1' },
        },
      },
      { method: 'expert.read', params: { name: 'researcher', workspaceId: 'w1' } },
    ]);
  });

  it('读回来的是正文本身', async () => {
    const bridge = fakeBridge({ 'skill.read': { name: 'research', body: '# 技能' } });

    const body = await readAsset(bridge, 'skill', 'research', 'w1');

    expect(body).toBe('# 技能');
  });

  it('读不到时给不出正文，而不是一个空串', async () => {
    const bridge = fakeBridge({ 'skill.read': new Error('资产不存在') });

    const body = await readAsset(bridge, 'skill', '没有的', 'w1');

    expect(body).toBeUndefined();
  });

  it('写入带上工作区标识——它只落在工作区那一层', async () => {
    const bridge = fakeBridge({ 'skill.write': { name: 'research' } });

    await writeAsset(bridge, 'skill', 'research', '# 新正文', 'w1');

    expect(bridge.calls).toEqual([
      { method: 'plugin.list' },
      {
        method: 'plugin.call',
        params: {
          pluginId: 'fixture-skill',
          method: 'skill.write',
          params: { name: 'research', body: '# 新正文', workspaceId: 'w1' },
        },
      },
    ]);
  });

  it('没有工作区标识时不带这个字段——由宿主用它选中的那个', async () => {
    const bridge = fakeBridge({ 'expert.write': { name: 'researcher' } });

    await writeAsset(bridge, 'expert', 'researcher', '# 新正文', '');

    expect(bridge.calls[0]?.params).toEqual({ name: 'researcher', body: '# 新正文' });
  });

  it('写失败时如实说没写成', async () => {
    const bridge = fakeBridge({ 'skill.write': new Error('写不进去') });

    const ok = await writeAsset(bridge, 'skill', 'research', '# 新正文', 'w1');

    expect(ok).toBe(false);
  });
});
