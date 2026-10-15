// @vitest-environment jsdom
import { createAutomationService } from '@topos/plugin-automation/surface/data/automation-service.js';
/**
 * 「定时任务」这一块**被停用之后，这一屏说什么**。
 *
 * 能力块缺省全开、界面上关得掉（该插件清单不给 `pinnedReason`：
 * "我不想让它在我不在场时替我跑东西"是这一块的要求，不是它的缺陷）。关掉之后调度
 * 循环当拍就不再交付（`loop.ts` 每一拍读一次开关），于是屏幕上那些"下一次 09:00"
 * 全部变成假话——**而没有任何一处会报错**。这一份用例守的就是那句话被说出来了。
 *
 * ## 三条判据，第三条最容易漏
 *
 *  1. **关着时那一页有一格说明**，而不是一屏什么都没变的列表。
 *  2. **说明不是报错**：这一页读得出来、任务也都还在，只是不再被执行。把它画成
 *     `role="alert"` 的失败段，用户会以为自己的任务没了。
 *  3. **"还没问到"不许被说成"已停用"**。`capabilities` 是空表有两种来路——还没连上
 *     宿主，以及宿主老得不回开关表。两种都不是"用户关掉了它"，而那句话
 *     一旦说出口就是一条用户无法证伪的假话（他去插件页一看，那一格明明开着）。
 *
 * 断言一律落在 `data-*` 与端口字段上，不断措辞（`topos/no-presentation-assertion`）。
 */
import { cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  useAutomation,
  type AutomationPort,
} from '@topos/plugin-automation/surface/application/use-automation.js';
import { emptyAutomation } from '@topos/plugin-automation/surface/model/automation-view.js';
import { AutomationPane } from '@topos/plugin-automation/surface/ui/AutomationPane.js';
import type { HostBridge } from '@topos/ui/rpc.js';
import type { CapabilityRow } from '@topos/ui/surface.js';

import { createFakeHost } from './fake-app-host.js';
import { renderAutomationSurface } from './automation-surface-harness.js';

afterEach(cleanup);

const bridge = { call: vi.fn(async () => ({})) } as unknown as HostBridge;

function capability(enabled: boolean): readonly CapabilityRow[] {
  return [
    {
      id: 'automation',
      enabled,
    },
  ];
}

/** 这一块的开关**只由它自己那一行决定**，别的能力块拨了不算数。 */
const OTHER_BLOCK: readonly CapabilityRow[] = [{ id: 'fixture-reader', enabled: true }];

function portOf(capabilities: readonly CapabilityRow[]): AutomationPort {
  // 路由不停在这一页上：这一份用例问的是"开关读没读到"，不是取数。
  return renderHook(() =>
    useAutomation(createAutomationService(bridge), false, emptyAutomation(), vi.fn(), capabilities),
  ).result.current;
}

describe('能力开关读的是这一块自己那一行', () => {
  it('这一块关着时端口如实说它关着', () => {
    expect(portOf(capability(false)).capabilityDisabled).toBe(true);
  });

  it('这一块开着时端口不说它关着', () => {
    expect(portOf(capability(true)).capabilityDisabled).not.toBe(true);
  });

  /**
   * **空表不是"关着"。** 还没连上宿主、以及老宿主不回开关表，两种都会
   * 得到空表；把它读成"用户关掉了它"，界面就会在开场那一帧对着一个什么都没做的
   * 用户宣布他停用了这一块。
   */
  it('还没问到这张表时不下结论', () => {
    expect(portOf([]).capabilityDisabled).not.toBe(true);
    expect(portOf(OTHER_BLOCK).capabilityDisabled).not.toBe(true);
  });
});

describe('停用时这一页说得出为什么', () => {
  it('关着时摆出那一格说明', () => {
    const view = render(
      <AutomationPane automation={{ ...emptyAutomation(), capabilityDisabled: true }} />,
    );

    expect(view.container.querySelector('[data-automation-capability="disabled"]')).not.toBeNull();
  });

  it('那一格不是一次失败——这一页读得出来，任务也都还在', () => {
    const view = render(
      <AutomationPane automation={{ ...emptyAutomation(), capabilityDisabled: true }} />,
    );

    const notice = view.container.querySelector('[data-automation-capability="disabled"]');

    expect([
      notice?.getAttribute('role'),
      view.container.querySelector('[data-automation-error]'),
      view.container.querySelector('[data-automation-action-error]'),
    ]).toEqual(['status', null, null]);
  });

  /** **这一页照常摆得出来。** 关掉的是"新的触发会不会被交付"，不是"这些任务在不在"。 */
  it('关着时任务列表照常在，不整页让位', () => {
    const view = render(
      <AutomationPane automation={{ ...emptyAutomation(), capabilityDisabled: true }} />,
    );

    const tabs = [...view.container.querySelectorAll('[data-tab]')].map((one) =>
      one.getAttribute('data-tab'),
    );

    expect([view.container.querySelector('[data-view="automation"]') === null, tabs]).toEqual([
      false,
      ['automation-tasks', 'automation-templates', 'automation-runs'],
    ]);
  });

  it('开着时那一格不出现', () => {
    const view = render(<AutomationPane automation={emptyAutomation()} />);

    expect(view.container.querySelector('[data-automation-capability]')).toBeNull();
  });
});

/**
 * **这两条守的是那根线真的接上了。**
 *
 * 上面两组各自成立仍然证明不了这件事：hook 读得出开关、组件画得出说明，而中间那一步
 * ——骨架把能力块表递进 `useAutomation`——漏掉不会让上面任何一条红（那个参数有缺省值，
 * 缺省是空表，空表的结论恰好是"不下结论"）。本仓有过实证：`orphanJobsOf` 有实现、
 * 有用例、有导出，全仓零调用者。因此这两条从插件 Surface 打起，钉住上下文接线。
 */
function hostWithCapabilities(
  rows: readonly { id: string; packageName: string; enabled: boolean; selfEnabled: boolean }[],
): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  host.call = async (method, params) =>
    method === 'plugin.list'
      ? [
          ...((await inner(method, params)) as unknown[]),
          ...rows.map(({ id, packageName, ...enablement }) => ({
            id: packageName,
            capability: { key: id },
            enablement,
          })),
        ]
      : inner(method, params);
  return host;
}

const AUTOMATION_ROW = { id: 'automation', packageName: '@topos/plugin-automation' };

describe('骨架把能力块表递到了这一屏', () => {
  it('宿主报这一块关着时，这一页上真的出现那一格', async () => {
    renderAutomationSurface(
      hostWithCapabilities([{ ...AUTOMATION_ROW, enabled: false, selfEnabled: false }]),
      { capabilities: [{ id: 'automation', enabled: false }] },
    );

    await waitFor(() => {
      expect(document.querySelector('[data-automation-capability="disabled"]')).not.toBeNull();
    });
  });

  it('宿主报这一块开着时，这一页上没有那一格', async () => {
    renderAutomationSurface(
      hostWithCapabilities([{ ...AUTOMATION_ROW, enabled: true, selfEnabled: true }]),
      { capabilities: [{ id: 'automation', enabled: true }] },
    );

    // 先等这一屏画出来，再断言那一格不在——不等的话，这条对着一个还没渲染的页面永远绿。
    await waitFor(() => {
      expect(document.querySelector('[data-view="automation"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-automation-capability]')).toBeNull();
  });
});
