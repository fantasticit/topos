/**
 * **插件页签此前只读**：界面调 `plugin.list`，而宿主上的 `plugin.audit` /
 * `plugin.enable` / `plugin.disable` 一次都没被调过——用户在界面上看得见插件，
 * 却只能去命令行开关它。
 *
 * 一条产品约束（页签上那个 `data-audit-before-enable` 标记，不是装饰）：
 * **启用之前先看审计**。审计的全部意义就在于"运行起来才知道它要什么"是不可接受的：
 * 清单是权限声明，看不到声明就点下去的启用等于没有审批这一步。
 *
 * 因此这里最硬的两条断言是：点"启用"时 `plugin.enable` **还没被调**；审计拿不到时
 * **给不出启用的入口**。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginPane } from '@/PluginPane.js';
import { auditPlugin, loadPlugins, setPluginEnabled } from '@/plugin-commands.js';
import type { HostBridge } from '@/host-bridge.js';

afterEach(() => {
  cleanup();
});

const AUDIT = {
  manifest: {
    id: '@topos/demo',
    name: '演示插件',
    description: '一个用来试的插件',
    version: '1.0.0',
    capabilities: ['network', 'subprocess'],
    contributions: ['tool'],
    activation: ['session-start'],
    entry: 'dist/main.js',
  },
  policy: { mode: 'read-only', network: true, subprocess: true, askUser: false },
};

const AUDIT_VIEW = {
  id: '@topos/demo',
  name: '演示插件',
  capabilities: ['network', 'subprocess'],
  mode: 'read-only',
  network: true,
  subprocess: true,
  askUser: false,
};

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

describe('插件的审计与开关（取数一侧）', () => {
  it('审计走 plugin.audit，带上插件标识', async () => {
    const bridge = fakeBridge({ 'plugin.audit': AUDIT });

    await auditPlugin(bridge, '@topos/demo');

    expect(bridge.calls).toEqual([{ method: 'plugin.audit', params: { id: '@topos/demo' } }]);
  });

  it('审计结果里"它要什么"与"因此被怎么关着跑"都带回来', async () => {
    const bridge = fakeBridge({ 'plugin.audit': AUDIT });

    const audited = await auditPlugin(bridge, '@topos/demo');

    expect(audited).toEqual(AUDIT_VIEW);
  });

  it('清单坏掉、审计抛错时给不出审计——不是给一份"什么都不要"的空声明', async () => {
    const bridge = fakeBridge({ 'plugin.audit': new Error('插件清单非法') });

    const audited = await auditPlugin(bridge, '@topos/demo');

    expect(audited).toBeUndefined();
  });

  it('启用走 plugin.enable，停用走 plugin.disable', async () => {
    const bridge = fakeBridge({
      'plugin.enable': { id: '@topos/demo', enabled: true },
      'plugin.disable': { id: '@topos/demo', enabled: false },
    });

    await setPluginEnabled(bridge, '@topos/demo', true);
    await setPluginEnabled(bridge, '@topos/demo', false);

    expect(bridge.calls.map((one) => one.method)).toEqual(['plugin.enable', 'plugin.disable']);
  });

  it('开关的回执以宿主为准——它说没生效就是没生效', async () => {
    const bridge = fakeBridge({ 'plugin.enable': { id: '@topos/demo', enabled: false } });

    const row = await setPluginEnabled(bridge, '@topos/demo', true);

    expect(row).toEqual({ id: '@topos/demo', enabled: false });
  });

  it('开关失败时给不出回执，不冒充成功', async () => {
    const bridge = fakeBridge({ 'plugin.enable': new Error('插件不存在') });

    const row = await setPluginEnabled(bridge, '@topos/demo', true);

    expect(row).toBeUndefined();
  });

  it('清单里坏掉的那一条带着错说明留在表里——看不见就修不动', async () => {
    const bridge = fakeBridge({
      'plugin.list': [
        { id: '@topos/demo', enabled: true },
        { id: '@topos/broken', enabled: false, error: '清单非法' },
      ],
    });

    const rows = await loadPlugins(bridge);

    expect(rows).toEqual([
      { id: '@topos/demo', enabled: true },
      { id: '@topos/broken', enabled: false, error: '清单非法' },
    ]);
  });

  it('宿主不认 plugin.list 时给空表，不是让整页崩掉', async () => {
    const bridge = fakeBridge({ 'plugin.list': new Error('未知方法 plugin.list') });

    await expect(loadPlugins(bridge)).resolves.toEqual([]);
  });
});

describe('插件页签上的启用流程', () => {
  it('点启用先去审计，此刻还没有启用任何东西', async () => {
    const user = userEvent.setup();
    const audit = vi.fn(async () => AUDIT_VIEW);
    const enable = vi.fn();
    render(
      <PluginPane
        plugins={[{ id: '@topos/demo', enabled: false }]}
        onAudit={audit}
        onSetEnabled={enable}
      />,
    );

    await user.click(document.querySelector('[data-plugin-enable="@topos/demo"]')!);

    expect([audit.mock.calls, enable.mock.calls]).toEqual([[['@topos/demo']], []]);
  });

  it('审计里的声明露在界面上——审批的人得看得见它要什么', async () => {
    const user = userEvent.setup();
    render(
      <PluginPane
        plugins={[{ id: '@topos/demo', enabled: false }]}
        onAudit={async () => AUDIT_VIEW}
        onSetEnabled={() => undefined}
      />,
    );

    await user.click(document.querySelector('[data-plugin-enable="@topos/demo"]')!);

    const card = document.querySelector('[data-plugin-audit="@topos/demo"]');
    expect([
      card?.getAttribute('data-audit-capabilities'),
      card?.getAttribute('data-audit-mode'),
      card?.getAttribute('data-audit-network'),
      card?.getAttribute('data-audit-subprocess'),
    ]).toEqual(['network,subprocess', 'read-only', 'true', 'true']);
  });

  it('看过审计再确认才真启用', async () => {
    const user = userEvent.setup();
    const enable = vi.fn();
    render(
      <PluginPane
        plugins={[{ id: '@topos/demo', enabled: false }]}
        onAudit={async () => AUDIT_VIEW}
        onSetEnabled={enable}
      />,
    );

    await user.click(document.querySelector('[data-plugin-enable="@topos/demo"]')!);
    await user.click(document.querySelector('[data-plugin-enable-confirm="@topos/demo"]')!);

    expect(enable.mock.calls).toEqual([['@topos/demo', true]]);
  });

  /*
   * 审计拿不到 = 这份清单读不出来。此时"启用"这一步根本不该有入口：
   * 一个连声明都解析不出的插件，用户点下去等于批了一份他没看过、也无法看的东西。
   */
  it('审计拿不到时给不出确认入口，也就启用不了', async () => {
    const user = userEvent.setup();
    const enable = vi.fn();
    render(
      <PluginPane
        plugins={[{ id: '@topos/demo', enabled: false }]}
        onAudit={async () => undefined}
        onSetEnabled={enable}
      />,
    );

    await user.click(document.querySelector('[data-plugin-enable="@topos/demo"]')!);

    expect([
      document.querySelector('[data-plugin-enable-confirm="@topos/demo"]'),
      document.querySelector('[data-plugin-audit-failed="@topos/demo"]') === null,
      enable.mock.calls.length,
    ]).toEqual([null, false, 0]);
  });

  it('停用不必先审计——收回权限不需要审批', async () => {
    const user = userEvent.setup();
    const audit = vi.fn();
    const enable = vi.fn();
    render(
      <PluginPane
        plugins={[{ id: '@topos/demo', enabled: true }]}
        onAudit={audit}
        onSetEnabled={enable}
      />,
    );

    await user.click(document.querySelector('[data-plugin-disable="@topos/demo"]')!);

    expect([enable.mock.calls, audit.mock.calls.length]).toEqual([[['@topos/demo', false]], 0]);
  });

  it('清单里读不出来的那一条标出来，且不给启用入口', () => {
    render(
      <PluginPane
        plugins={[{ id: '@topos/broken', enabled: false, error: '清单非法' }]}
        onAudit={async () => undefined}
        onSetEnabled={() => undefined}
      />,
    );

    expect([
      document.querySelector('[data-plugin="@topos/broken"]')?.getAttribute('data-plugin-error'),
      document.querySelector('[data-plugin-enable="@topos/broken"]'),
    ]).toEqual(['清单非法', null]);
  });
});
