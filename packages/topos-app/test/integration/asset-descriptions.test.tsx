/**
 * **技能与专家的清单要带描述。**
 *
 * 模型那一侧早就看得见（`skillCatalogOf` 把「名字 —— 适用时机」填进系统提示词），
 * 界面上却只有一排 `research`、`reviewing` 这样的标识符：用户看不出每个是干什么的，
 * 只能靠猜或者去翻文件。
 *
 * 三条要守的：描述要一路传到界面；**没有描述的条目照常显示**（抠不出来不等于不存在）；
 * 老版本 sidecar 返回纯字符串数组时**退化成只有名字**，不能让整栏空掉或整页崩掉。
 */
import { describe, expect, it, vi } from 'vitest';

import { assetsOf } from '@/features/skill-catalog/data/asset-adapter.js';
import { loadWorkspaceAssets } from '@/features/skill-catalog/data/catalog-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge {
  return {
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'plugin.list') {
        return [{ id: 'fixture-skill', controls: ['skill.list'] }];
      }
      const target =
        method === 'plugin.call' && typeof params?.method === 'string' ? params.method : method;
      return rows[target] ?? [];
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('资产清单的取数', () => {
  it('技能与专家的描述一路带回来', async () => {
    const bridge = fakeBridge({
      'skill.list': [{ name: 'research', description: '把一个模糊问题查清楚' }],
      'expert.list': [{ name: 'researcher', description: '调研员，只读不改' }],
    });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(assets.skills).toEqual([{ name: 'research', description: '把一个模糊问题查清楚' }]);
    expect(assets.experts).toEqual([{ name: 'researcher', description: '调研员，只读不改' }]);
  });

  it('宿主没给描述时只留名字——那一条不该消失', async () => {
    const bridge = fakeBridge({ 'skill.list': [{ name: '手写的' }] });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(assets.skills).toEqual([{ name: '手写的' }]);
  });

  /*
   * **老版本 sidecar 返回的是纯字符串数组。** 桌面端与宿主是两个进程、各自升级，
   * 不认那种形态的后果是技能栏整个空掉——用户以为技能都没了，而它们全在。
   */
  it('老形态（纯字符串数组）退化成只有名字，不是空表', async () => {
    const bridge = fakeBridge({ 'skill.list': ['research', 'reviewing'] });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(assets.skills).toEqual([{ name: 'research' }, { name: 'reviewing' }]);
  });

  it('工作流仍是名字数组，不跟着改', async () => {
    const bridge = fakeBridge({ 'workflow.list': ['走查'] });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(assets.workflows).toEqual(['走查']);
  });
});

describe('描述接到发射台条目上', () => {
  it('assetsOf 把描述带成 summary——技能菜单据此搜得到、看得见', () => {
    const listed = assetsOf(
      [{ name: 'research', description: '把一个模糊问题查清楚' }, { name: '手写的' }],
      [{ name: 'researcher', description: '调研员' }],
      'w1',
    );

    expect(listed).toEqual([
      { kind: 'skill', id: 'research', workspaceId: 'w1', summary: '把一个模糊问题查清楚' },
      { kind: 'skill', id: '手写的', workspaceId: 'w1' },
      { kind: 'expert', id: 'researcher', workspaceId: 'w1', summary: '调研员' },
    ]);
  });
});
