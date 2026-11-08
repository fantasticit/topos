/**
 * Wire：**能力块那一组（「内置插件」）真的出现在插件页上，并且真的接到了宿主的 RPC。**
 *
 * `CapabilityPane` 自己那几条用例只证明它画得对，证明不了有人在用它——本仓为
 * 「有实现、有用例、零调用者」栽过（`orphanJobsOf`）。这里的判据因此落在
 * **同一屏上两组都在**、**点一下真的发出了 `plugin.set-enabled`**、**拨成功之后命令表
 * 真的被重读** 三件事上。
 *
 * 旧的「内核级插件」一组已随 `toposKernel` 轨删除（design §23.6）：页签正文只剩
 * 「可配置的插件」与「内置插件」两组，判据落在两组各自的结构属性上。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginsPane } from '@/app/composition/AppPanes.js';
import { createHostActions } from '@/app/composition/host-actions.js';
import { emptyLive, reduceLive, type LiveAction } from '@/app/composition/live-state.js';
import {
  loadCapabilities,
  setCapabilityEnabled,
} from '@/features/capabilities/data/capability-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import { pluginListWireOf } from '../plugin-list-wire.js';

afterEach(() => {
  cleanup();
});

/** 一个带设置页面的目录插件：它进「可配置的插件」一组。 */
const CATALOG = [
  {
    id: '@fixture/plugin-configurable',
    version: '1.0.0',
    digest: 'sha256-fixture',
    source: 'bundled' as const,
    state: 'active' as const,
    capability: { title: '示例插件', description: '示例说明。', icon: null },
    surfaces: [],
  },
];

const CAPS = [
  {
    id: 'fixture-foundation',
    packageName: '@fixture/plugin-foundation',
    enabled: true,
    selfEnabled: true,
  },
  {
    id: 'fixture-pinned',
    packageName: '@fixture/plugin-pinned',
    enabled: true,
    selfEnabled: true,
    pinned: '产品形态本身。',
  },
];

/** 同一张表的线上形状（`plugin.list` 行 + 启用栏）。 */
const WIRE = pluginListWireOf(CAPS);

function fakeBridge(replies: Readonly<Record<string, unknown>>): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> }>;
} {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  return {
    calls,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      calls.push(params === undefined ? { method } : { method, params });
      const reply = replies[method];
      if (reply instanceof Error) {
        throw reply;
      }
      return reply;
    }),
  } as unknown as HostBridge & {
    readonly calls: Array<{ method: string; params?: Record<string, unknown> }>;
  };
}

describe('插件页把两组分开列', () => {
  it('「可配置的插件」与「内置插件」同屏，旧的内核级插件组不再出现', () => {
    render(<PluginsPane capabilities={CAPS} pluginCatalog={CATALOG} />);

    expect(document.querySelectorAll('[data-plugin-catalog-group]').length).toBe(1);
    expect(document.querySelectorAll('[data-capability-group]').length).toBe(1);
    const kinds = [...document.querySelectorAll('[data-capability-card]')].map((one) =>
      one.getAttribute('data-connector-kind'),
    );
    expect(kinds).toEqual(['capability', 'capability']);
    expect(document.querySelectorAll('[data-kernel-plugin], [data-kernel-plugins]').length).toBe(0);
  });

  it('只有能力块那一组标着「下次运行生效」', () => {
    render(<PluginsPane capabilities={CAPS} pluginCatalog={CATALOG} />);

    const scoped = [...document.querySelectorAll('[data-capability-scope="next-run"]')];
    expect(scoped.length).toBe(1);
    expect(scoped[0]?.querySelectorAll('[data-catalog-plugin]').length).toBe(0);
  });

  it('目录为空时能力块照样列出来——那一组空着不等于整页空着', () => {
    render(<PluginsPane capabilities={CAPS} />);

    expect(document.querySelectorAll('[data-capability]').length).toBe(2);
  });

  it('拨一块时把插件标识与目标状态交给回调', async () => {
    const user = userEvent.setup();
    const set = vi.fn();
    render(<PluginsPane capabilities={CAPS} onSetCapabilityEnabled={set} />);

    await user.click(document.querySelector('[data-capability-toggle="fixture-foundation"]')!);

    expect(set.mock.calls).toEqual([['@fixture/plugin-foundation', false]]);
  });
});

describe('插件管理面的启停与模型指派', () => {
  it('列表走 plugin.list 的启用栏', async () => {
    const bridge = fakeBridge({ 'plugin.list': WIRE });

    await expect(loadCapabilities(bridge)).resolves.toEqual([
      {
        id: 'fixture-foundation',
        packageName: '@fixture/plugin-foundation',
        enabled: true,
        selfEnabled: true,
      },
      {
        id: 'fixture-pinned',
        packageName: '@fixture/plugin-pinned',
        enabled: true,
        selfEnabled: true,
        pinned: '产品形态本身。',
      },
    ]);
    expect(bridge.calls).toEqual([{ method: 'plugin.list' }]);
  });

  it('拨一下走 plugin.set-enabled，且**回执就是整张表**——地基一关，别的块当场跟着变', async () => {
    const bridge = fakeBridge({ 'plugin.set-enabled': WIRE });

    const rows = await setCapabilityEnabled(bridge, '@fixture/plugin-foundation', false);

    expect(rows?.map((one) => one.id)).toEqual(['fixture-foundation', 'fixture-pinned']);
    expect(bridge.calls).toEqual([
      {
        method: 'plugin.set-enabled',
        params: { pluginId: '@fixture/plugin-foundation', enabled: false },
      },
    ]);
  });

  it('宿主拒绝时不吞错：把宿主的拒绝原样交给调用方', async () => {
    const refusal = new Error('停不掉');
    const bridge = fakeBridge({ 'plugin.set-enabled': refusal });

    await expect(setCapabilityEnabled(bridge, '@fixture/plugin-pinned', false)).rejects.toBe(
      refusal,
    );
  });

  it('宿主拒绝启停时经错误提示通道说出宿主给的理由，并把开关弹回真实状态', async () => {
    const refusal = Object.assign(new Error('宿主给的拒绝理由'), {
      data: { code: 'PLUGIN_PINNED' },
    });
    const bridge = fakeBridge({ 'plugin.set-enabled': refusal, 'plugin.list': WIRE });
    const dispatch = vi.fn();
    const actions = createHostActions(bridge, 'workspace-1', dispatch);

    await actions.setCapabilityEnabled('@fixture/plugin-pinned', false);

    expect(dispatch).toHaveBeenCalledWith({ type: 'error', message: refusal.message });
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'hydrate', capabilities: expect.any(Array) }),
    );
  });

  it('模型保存失败通过接线返回 false，二级页的「模型」一节据此留在原处', async () => {
    const bridge = fakeBridge({
      'plugin.set-model': new Error('档案已删除'),
      'plugin.list': WIRE,
    });
    const dispatch = vi.fn();
    const actions = createHostActions(bridge, 'workspace-1', dispatch);

    await expect(
      actions.setCapabilityModel('@acme/plugin-document-reader', 'acme.document-reader', 'missing'),
    ).resolves.toBe(false);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
  });

  it('启停成功后重读一次命令表与插件目录，并把新表灌回界面', async () => {
    const listing = { commands: [], rejected: [] };
    const bridge = fakeBridge({
      'plugin.set-enabled': WIRE,
      'plugin.commands': listing,
      'plugin.list': [],
    });
    const dispatch = vi.fn();
    const actions = createHostActions(bridge, 'workspace-1', dispatch);

    await actions.setCapabilityEnabled('@fixture/plugin-foundation', false);

    expect(bridge.calls.map((one) => one.method)).toEqual([
      'plugin.set-enabled',
      'plugin.commands',
      'plugin.list',
    ]);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'hydrate', pluginCommandsRead: 'ok' }),
    );
    expect(dispatch).toHaveBeenCalledWith({ type: 'hydrate', pluginCatalog: [], capabilities: [] });
  });

  it('非宿主业务错误（连接断开等）不把技术文本给用户，走兜底句', async () => {
    const broken = new Error('connection closed: socket hang up');
    const bridge = fakeBridge({ 'plugin.set-enabled': broken, 'plugin.list': WIRE });
    const dispatch = vi.fn();
    const actions = createHostActions(bridge, 'workspace-1', dispatch);

    await actions.setCapabilityEnabled('@fixture/plugin-pinned', false);

    const shown = dispatch.mock.calls
      .map(([action]) => action as { type: string; message?: string })
      .find((action) => action.type === 'error');
    expect(shown?.message).toBeDefined();
    expect(shown?.message).not.toContain(broken.message);
  });

  it('宿主拒绝启停时不重读命令表——表没有变', async () => {
    const bridge = fakeBridge({
      'plugin.set-enabled': new Error('停不掉'),
      'plugin.list': WIRE,
      'plugin.commands': { commands: [], rejected: [] },
    });
    const actions = createHostActions(bridge, 'workspace-1', vi.fn());

    await actions.setCapabilityEnabled('@fixture/plugin-pinned', false);

    // 拒绝之后只重读一次开关表把开关弹回去；命令表没有变，不重读。
    expect(bridge.calls.map((one) => one.method)).toEqual(['plugin.set-enabled', 'plugin.list']);
  });

  it.each([false, true])('清理失败只显示一次恢复提示（行内：%s）', async (inline) => {
    const target = CAPS[0]!;
    const refusal = Object.assign(new Error('恢复步骤夹具'), {
      data: { code: 'PLUGIN_CLEANUP_PENDING', pluginIds: [target.packageName] },
    });
    const bridge = fakeBridge({
      'plugin.set-enabled': refusal,
      'plugin.list': pluginListWireOf([
        {
          ...target,
          enabled: inline,
          ...(inline ? { needsConfig: `附加说明。${refusal.message}` } : {}),
        },
      ]),
    });
    let live = emptyLive();
    const dispatch = (action: LiveAction) => {
      live = reduceLive(live, action);
    };
    await createHostActions(bridge, 'workspace-1', dispatch).setCapabilityEnabled(
      target.packageName,
      inline,
    );
    expect(live.lastError).toBe(inline ? '' : refusal.message);
    expect(live.capabilities).toEqual([expect.objectContaining({ enabled: inline })]);
  });

  it('后续成功切换时清掉之前的操作提示，保留行内恢复步骤', async () => {
    const [dependency, dependent] = CAPS;
    const refusal = Object.assign(new Error('恢复步骤夹具'), {
      data: { code: 'PLUGIN_CLEANUP_PENDING', pluginIds: [dependent!.packageName] },
    });
    const replies: Record<string, unknown> = { 'plugin.set-enabled': refusal, 'plugin.list': WIRE };
    const bridge = fakeBridge(replies);
    let live = emptyLive();
    const dispatch = (action: LiveAction) => {
      live = reduceLive(live, action);
    };
    const actions = createHostActions(bridge, 'workspace-1', dispatch);
    await actions.setCapabilityEnabled(dependency!.packageName, false);
    expect(live.lastError).toBe(refusal.message);

    const unrelated = pluginListWireOf([
      { ...dependency, needsConfig: refusal.message },
      dependent,
    ]);
    replies['plugin.set-enabled'] = unrelated;
    replies['plugin.list'] = unrelated;
    await actions.setCapabilityEnabled(dependency!.packageName, true);
    expect(live.lastError).toBe(refusal.message);

    const recovered = pluginListWireOf([
      dependency,
      { ...dependent, needsConfig: refusal.message },
    ]);
    replies['plugin.set-enabled'] = recovered;
    replies['plugin.list'] = recovered;
    await actions.setCapabilityEnabled(dependency!.packageName, true);
    expect(live.lastError).toBe('');
    expect(live.capabilities).toEqual(
      expect.arrayContaining([expect.objectContaining({ needsConfig: refusal.message })]),
    );

    dispatch({ type: 'error', message: '其他操作夹具', code: 'UNRELATED_ERROR' });
    await actions.setCapabilityEnabled(dependency!.packageName, true);
    expect(live.lastErrorCode).toBe('UNRELATED_ERROR');
  });
});
