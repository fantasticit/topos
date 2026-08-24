/**
 * **停用一个内核级插件：这一屏上把点头收回去的那条路。**
 *
 * 此前这一页只有「批准并加载」。已经装进进程的那张卡干脆连按钮都不给，注释写的是
 * 「真正要收回它得关掉客户端，而那句话不该伪装成一个按钮」——那在当时是诚实的，
 * 因为整条链上（core 的账本、宿主的控制面、这一页）一处撤销的路都没有。
 *
 * 现在有了，于是这一屏欠用户两样东西：**一个撤得掉的入口**，以及**一句不吹牛的话**。
 *
 * ## 判据
 *
 *  1. 批过的、装上的才给停用入口；从没批过的那张卡上没有它——那里没有可撤的对象。
 *  2. 与批准对称，**两步才点得下去**：这同样是一次带后果的动作（那个包正在跑）。
 *  3. 二次确认里必须**说得出做不到的那一半**：已经载入的代码要重启才清得掉。
 *     判据落在"那段说明在不在"，不落在它逐字怎么写——措辞会改，而这句话必须在。
 *  4. 点下去交出的是**插件标识，不带摘要**：撤销针对的是这个包，不是某一份内容
 *     （宿主那边同一条裁决：要求摘要一致的话，刚被改过内容的包反而撤不掉，
 *     而那正是最该撤的情形）。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { KernelPluginPane } from '@/KernelPluginPane.js';
import type { KernelPluginRow } from '@/kernel-plugin-commands.js';
import { revokeKernelPlugin } from '@/kernel-plugin-commands.js';
import type { HostBridge } from '@/host-bridge.js';

afterEach(() => {
  cleanup();
});

const DIGEST = `sha256:${'a'.repeat(64)}`;

const BASE: KernelPluginRow = {
  id: 'acme',
  root: '/home/plugins/acme',
  digest: DIGEST,
  registers: {
    tools: ['acme_search'],
    events: [],
    interceptors: [],
    experts: [],
    ui: [],
    prompts: [],
    commands: [],
  },
  state: 'unknown',
  loaded: false,
};

const LOADED: KernelPluginRow = { ...BASE, state: 'trusted', loaded: true };
const APPROVED: KernelPluginRow = { ...BASE, state: 'trusted', loaded: false };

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
      return reply ?? {};
    }),
    attach: vi.fn(),
    subscribe: vi.fn(),
  } as never;
}

describe('停用入口：什么时候给、什么时候不给', () => {
  it('已经装进这个进程的那张卡给得出停用', () => {
    render(<KernelPluginPane plugins={[LOADED]} onRevoke={() => undefined} />);

    expect(document.querySelector('[data-kernel-revoke="acme"]')).not.toBeNull();
  });

  it('批过但还没装上的也给：账本上那条记录同样该撤得掉', () => {
    render(<KernelPluginPane plugins={[APPROVED]} onRevoke={() => undefined} />);

    expect(document.querySelector('[data-kernel-revoke="acme"]')).not.toBeNull();
  });

  it('从没批过的那张卡上没有停用——那里没有可撤的对象', () => {
    render(<KernelPluginPane plugins={[BASE]} onRevoke={() => undefined} />);

    expect(document.querySelector('[data-kernel-revoke="acme"]')).toBeNull();
  });

  it('宿主没给这条路时不摆按钮', () => {
    render(<KernelPluginPane plugins={[LOADED]} />);

    expect(document.querySelector('[data-kernel-revoke="acme"]')).toBeNull();
  });
});

describe('停用要两步，且第一步得说清做不到的那一半', () => {
  it('点一下只摆出后果，不发生任何事', async () => {
    const onRevoke = vi.fn();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<KernelPluginPane plugins={[LOADED]} onRevoke={onRevoke} />);

    await user.click(document.querySelector('[data-kernel-revoke="acme"]') as HTMLElement);

    expect(document.querySelector('[data-kernel-revoke-card="acme"]')).not.toBeNull();
    expect(onRevoke).not.toHaveBeenCalled();
  });

  /**
   * **「重启后才彻底清除」这句话必须在。**
   *
   * 判据是那一格在不在（`data-kernel-revoke-restart`），不是它逐字写了什么——
   * 措辞会改，而这句话不许消失：没有它，用户会以为那段代码已经从进程里拿出去了，
   * 而它还在。这是这一屏唯一一条**关于我们做不到什么**的断言。
   */
  it('二次确认里说得出：已经载入的代码要重启才清得掉', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<KernelPluginPane plugins={[LOADED]} onRevoke={() => undefined} />);

    await user.click(document.querySelector('[data-kernel-revoke="acme"]') as HTMLElement);

    const said = document.querySelector('[data-kernel-revoke-restart]');
    expect((said?.textContent ?? '').trim()).not.toBe('');
  });

  it('确认之后才真的撤，交出去的是插件标识', async () => {
    const onRevoke = vi.fn();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<KernelPluginPane plugins={[LOADED]} onRevoke={onRevoke} />);

    await user.click(document.querySelector('[data-kernel-revoke="acme"]') as HTMLElement);
    await user.click(document.querySelector('[data-kernel-revoke-confirm="acme"]') as HTMLElement);

    expect(onRevoke).toHaveBeenCalledWith('acme');
  });

  it('取消就回到原样，什么都没发生', async () => {
    const onRevoke = vi.fn();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<KernelPluginPane plugins={[LOADED]} onRevoke={onRevoke} />);

    await user.click(document.querySelector('[data-kernel-revoke="acme"]') as HTMLElement);
    await user.click(document.querySelector('[data-kernel-revoke-cancel="acme"]') as HTMLElement);

    expect(document.querySelector('[data-kernel-revoke-card="acme"]')).toBeNull();
    expect(onRevoke).not.toHaveBeenCalled();
  });
});

describe('回送：撤销走的是它自己那条方法', () => {
  it('带的是插件标识，**不带摘要**——撤的是这个包，不是某一份内容', async () => {
    const bridge = fakeBridge({ 'plugin.kernel.revoke': { id: 'acme', restartRequired: true } });

    await revokeKernelPlugin(bridge, 'acme');

    expect(bridge.calls).toEqual([{ method: 'plugin.kernel.revoke', params: { id: 'acme' } }]);
  });

  it('宿主说要重启，这个结论原样带回来——界面要靠它决定说哪句话', async () => {
    const bridge = fakeBridge({
      'plugin.kernel.revoke': { id: 'acme', wasLoaded: true, restartRequired: true },
    });

    expect(await revokeKernelPlugin(bridge, 'acme')).toEqual({
      wasLoaded: true,
      restartRequired: true,
    });
  });

  /**
   * **老宿主不认这条方法时不许假装成功。**
   *
   * 那台机器上没有撤销这条路，而一个"点了没反应但也没报错"的按钮，会让用户以为
   * 插件已经停用了——对一个与运行时同权限的包来说，这个误解的代价比一条错误消息大。
   */
  it('宿主拒了这条方法就往上抛，不吞成"看起来成功了"', async () => {
    const bridge = fakeBridge({ 'plugin.kernel.revoke': new Error('未知方法') });

    await expect(revokeKernelPlugin(bridge, 'acme')).rejects.toThrow('未知方法');
  });
});
