/**
 * Wire：**能力块那一组真的出现在插件页上，并且真的接到了宿主的两条 RPC。**
 *
 * `CapabilityPane` 自己那几条用例只证明它画得对，证明不了有人在用它——本仓为
 * 「有实现、有用例、零调用者」栽过（`orphanJobsOf`）。这里的判据因此落在
 * **同一屏上两组都在** 与 **点一下真的发出了 `capability.set`** 两件事上。
 *
 * ## 「两组必须分开」这条裁决，前提换过一次
 *
 * 它原本挡的是**能力块 vs 沙箱插件**，理由那张表第一行写的是「同进程 / 独立进程」。
 * 沙箱那一路整条退役之后（「只有一种插件：内核级、与 core 同进程同信任级」），
 * 那一行连同「信任级不同」一起失效——今天同屏的两组进程相同、信任级也相同。
 *
 * **裁决仍然是分开，但理由换成了幸存下来的那两条：**
 *
 *  1. **两个"开关"不是同一种动作。** 能力块是一档可来回拨的偏好（拨错了拨回来，
 *     下一轮就好，`data-capability-scope="next-run"`）；内核插件那一档是一次
 *     **不可逆**的授信——点头即 `import()`，而 ESM 没有卸载，收回要重启客户端。
 *     摆成同一张表的两行，用户会用对待前者的随意去点后者。
 *  2. **可审计的对象只有一边有。** 内核插件卡片上是 id / 来源目录 / 内容摘要 /
 *     它声明要注册的名字——那是用户点头的全部依据；能力块没有这样的东西
 *     （它就是 core 的一部分，没有来源也没有摘要）。合成一张表，要么给能力块编一份
 *     它没有的材料，要么让内核插件那一栏空掉一半。
 *
 * 判据落在 `data-connector-kind` 上：同一屏、两种 kind、没有一张卡两边都算。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginsPane } from '@/app/composition/AppPanes.js';
import { createHostActions } from '@/app/composition/host-actions.js';
import {
  loadCapabilities,
  setCapabilityEnabled,
} from '@/features/capabilities/data/capability-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(() => {
  cleanup();
});

/** 一行待批的内核插件。卡片上那几样全是**机器事实**，插件自述一个字都没有。 */
const KERNEL = {
  plugins: [
    {
      id: '@me/demo-kernel',
      root: '/home/u/.topos/plugins/demo-kernel',
      digest: 'sha256-abc',
      state: 'unknown' as const,
      loaded: false,
      registers: {
        tools: ['demo_do'],
        events: [],
        interceptors: [],
        experts: [],
        ui: [],
        prompts: [],
        commands: [],
      },
    },
  ],
  rejected: [],
};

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
  it('能力块与内核级插件同屏，且各自带着自己的那一类标记', () => {
    render(<PluginsPane defaultTab="plugins" capabilities={CAPS} kernelPlugins={KERNEL} />);

    const kinds = [...document.querySelectorAll('[data-connector-card]')].map((one) =>
      one.getAttribute('data-connector-kind'),
    );
    expect(kinds.filter((one) => one === 'capability').length).toBe(2);
    expect(kinds.filter((one) => one === 'kernel-plugin').length).toBe(1);
  });

  /**
   * **两组的"开关"不是同一种动作，这一点必须在结构上看得出来。**
   *
   * 能力块整组标着「下次运行生效」（可逆）；内核插件那一组没有这个标记，因为它那一下
   * 不是"下次生效"，是**当场 import 且收不回来**。这条断言防的正是把两组合成一张表
   * ——合了之后，那个标记要么骗了内核插件那几行，要么就得整个拿掉。
   */
  it('只有能力块那一组标着「下次运行生效」，内核插件那一组不标', () => {
    render(<PluginsPane defaultTab="plugins" capabilities={CAPS} kernelPlugins={KERNEL} />);

    const scoped = [...document.querySelectorAll('[data-capability-scope="next-run"]')];
    expect(scoped.length).toBe(1);
    expect(scoped[0]?.querySelectorAll('[data-kernel-plugin]').length).toBe(0);
  });

  it('一个内核插件都没装时能力块照样列出来——那一栏空着不等于整页空着', () => {
    render(
      <PluginsPane
        defaultTab="plugins"
        capabilities={CAPS}
        kernelPlugins={{ plugins: [], rejected: [] }}
      />,
    );

    expect(document.querySelectorAll('[data-capability]').length).toBe(2);
  });

  it('拨一块时把标识与目标状态交给回调', async () => {
    const user = userEvent.setup();
    const set = vi.fn();
    render(<PluginsPane defaultTab="plugins" capabilities={CAPS} onSetCapabilityEnabled={set} />);

    await user.click(document.querySelector('[data-capability-toggle="fixture-foundation"]')!);

    expect(set.mock.calls).toEqual([['fixture-foundation', false]]);
  });
});

describe('能力块那两条 RPC', () => {
  it('列表走 capability.list', async () => {
    const bridge = fakeBridge({ 'capability.list': CAPS });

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
    expect(bridge.calls).toEqual([{ method: 'capability.list' }]);
  });

  it('拨一下走 capability.set，且**回执就是整张表**——地基一关，别的块当场跟着变', async () => {
    const bridge = fakeBridge({ 'capability.set': CAPS });

    const rows = await setCapabilityEnabled(bridge, 'fixture-foundation', false);

    expect(rows?.map((one) => one.id)).toEqual(['fixture-foundation', 'fixture-pinned']);
    expect(bridge.calls).toEqual([
      { method: 'capability.set', params: { id: 'fixture-foundation', enabled: false } },
    ]);
  });

  it('宿主拒绝时给不出回执——界面据此不刷新，用户看到的仍是真实状态', async () => {
    const bridge = fakeBridge({ 'capability.set': new Error('停不掉') });

    await expect(setCapabilityEnabled(bridge, 'fixture-pinned', false)).resolves.toBeUndefined();
  });

  it('模型保存失败通过接线返回 false，配置弹窗据此留在原处', async () => {
    const bridge = fakeBridge({
      'capability.set-model': new Error('档案已删除'),
      'capability.list': CAPS,
    });
    const dispatch = vi.fn();
    const actions = createHostActions(bridge, 'workspace-1', dispatch);

    await expect(
      actions.setCapabilityModel('document-reader', 'acme.document-reader', 'missing'),
    ).resolves.toBe(false);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
  });
});
