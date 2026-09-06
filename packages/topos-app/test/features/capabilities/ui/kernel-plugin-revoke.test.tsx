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
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  removeKernelPlugin,
  revokeKernelPlugin,
} from '@/features/capabilities/data/kernel-plugin-commands.js';
import { type KernelPluginRow } from '@/features/capabilities/model/kernel-plugin.js';
import { KernelPluginPane } from '@/features/capabilities/ui/KernelPluginPane.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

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
    connectors: [],
  },
  state: 'unknown',
  loaded: false,
};

const LOADED: KernelPluginRow = { ...BASE, state: 'trusted', loaded: true };
const APPROVED: KernelPluginRow = { ...BASE, state: 'trusted', loaded: false };

describe('删除插件包', () => {
  it('未批准的插件也能删除，经过二次确认后只交插件标识', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onRemove = vi.fn(async () => ({
      wasLoaded: false,
      restartRequired: false,
    }));
    render(<KernelPluginPane plugins={[BASE]} onRemove={onRemove} />);

    await user.click(document.querySelector('[data-kernel-remove="acme"]') as HTMLElement);
    expect(onRemove).not.toHaveBeenCalled();
    await user.click(document.querySelector('[data-kernel-remove-confirm="acme"]') as HTMLElement);

    expect(onRemove).toHaveBeenCalledWith('acme');
  });

  it('清单损坏的卡片也有删除入口', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onRemove = vi.fn(async () => ({ wasLoaded: false, restartRequired: false }));
    render(
      <KernelPluginPane
        plugins={[]}
        rejected={[{ id: 'broken', root: '/plugins/broken', error: '清单损坏' }]}
        onRemove={onRemove}
      />,
    );

    await user.click(document.querySelector('[data-kernel-remove="broken"]') as HTMLElement);
    await user.click(
      document.querySelector('[data-kernel-remove-confirm="broken"]') as HTMLElement,
    );

    expect(onRemove).toHaveBeenCalledWith('broken');
  });

  it('删除执行期间保留确认状态，宿主完成后才收起', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    let complete: ((value: { wasLoaded: boolean; restartRequired: boolean }) => void) | undefined;
    const pending = new Promise<{ wasLoaded: boolean; restartRequired: boolean }>((resolve) => {
      complete = resolve;
    });
    render(<KernelPluginPane plugins={[BASE]} onRemove={() => pending} />);

    await user.click(document.querySelector('[data-kernel-remove="acme"]') as HTMLElement);
    await user.click(document.querySelector('[data-kernel-remove-confirm="acme"]') as HTMLElement);

    expect(document.querySelector('[data-kernel-remove-card="acme"]')).not.toBeNull();
    expect(
      document.querySelector('[data-kernel-remove-card="acme"]')?.getAttribute('aria-busy'),
    ).toBe('true');

    complete?.({ wasLoaded: false, restartRequired: false });
    await waitFor(() => {
      expect(document.querySelector('[data-kernel-remove-card="acme"]')).toBeNull();
    });
  });

  it('宿主未完成删除时保留确认，并提供可重试的错误反馈', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<KernelPluginPane plugins={[BASE]} onRemove={async () => undefined} />);

    await user.click(document.querySelector('[data-kernel-remove="acme"]') as HTMLElement);
    await user.click(document.querySelector('[data-kernel-remove-confirm="acme"]') as HTMLElement);

    await waitFor(() => {
      expect(document.querySelector('[data-kernel-remove-error="acme"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-kernel-remove-card="acme"]')).not.toBeNull();
  });

  it('键盘打开删除确认后聚焦取消，按 Escape 返回删除入口', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(
      <KernelPluginPane
        plugins={[BASE]}
        onRemove={async () => ({ wasLoaded: false, restartRequired: false })}
      />,
    );

    const trigger = document.querySelector('[data-kernel-remove="acme"]') as HTMLElement;
    trigger.focus();
    await user.keyboard('{Enter}');

    expect(document.activeElement).toBe(
      document.querySelector('[data-kernel-remove-cancel="acme"]'),
    );
    await user.keyboard('{Escape}');

    expect(document.querySelector('[data-kernel-remove-card="acme"]')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-kernel-remove="acme"]'));
  });
});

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
    render(<KernelPluginPane plugins={[LOADED]} onRevoke={async () => undefined} />);

    expect(document.querySelector('[data-kernel-revoke="acme"]')).not.toBeNull();
  });

  it('批过但还没装上的也给：账本上那条记录同样该撤得掉', () => {
    render(<KernelPluginPane plugins={[APPROVED]} onRevoke={async () => undefined} />);

    expect(document.querySelector('[data-kernel-revoke="acme"]')).not.toBeNull();
  });

  it('从没批过的那张卡上没有停用——那里没有可撤的对象', () => {
    render(<KernelPluginPane plugins={[BASE]} onRevoke={async () => undefined} />);

    expect(document.querySelector('[data-kernel-revoke="acme"]')).toBeNull();
  });

  it('宿主没给这条路时不摆按钮', () => {
    render(<KernelPluginPane plugins={[LOADED]} />);

    expect(document.querySelector('[data-kernel-revoke="acme"]')).toBeNull();
  });
});

describe('停用要两步，且第一步得说清做不到的那一半', () => {
  it('点一下只摆出后果，不发生任何事', async () => {
    const onRevoke = vi.fn(async () => undefined);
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
    render(<KernelPluginPane plugins={[LOADED]} onRevoke={async () => undefined} />);

    await user.click(document.querySelector('[data-kernel-revoke="acme"]') as HTMLElement);

    const said = document.querySelector('[data-kernel-revoke-restart]');
    expect((said?.textContent ?? '').trim()).not.toBe('');
  });

  /**
   * **只对真的载入过的那些说重启。**
   *
   * 这一段此前是无条件摊开的，而停用入口对「已批准但本进程尚未载入」同样给
   * （`loaded: false`，也就是刚开应用、还没提交过任何一句话时的常态）——对那种情形
   * 「已载入的代码无法卸载」是一句**假话**，而这一整段的立论恰恰是"必须据实说"。
   */
  it('还没载入的那个不说「已载入的代码卸不掉」——那对它是假话', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<KernelPluginPane plugins={[APPROVED]} onRevoke={async () => undefined} />);

    await user.click(document.querySelector('[data-kernel-revoke="acme"]') as HTMLElement);

    expect(document.querySelector('[data-kernel-revoke-card="acme"]')).not.toBeNull();
    expect(document.querySelector('[data-kernel-revoke-restart]')).toBeNull();
  });

  it('确认之后才真的撤，交出去的是插件标识', async () => {
    const onRevoke = vi.fn(async () => undefined);
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<KernelPluginPane plugins={[LOADED]} onRevoke={onRevoke} />);

    await user.click(document.querySelector('[data-kernel-revoke="acme"]') as HTMLElement);
    await user.click(document.querySelector('[data-kernel-revoke-confirm="acme"]') as HTMLElement);

    expect(onRevoke).toHaveBeenCalledWith('acme');
  });

  it('取消就回到原样，什么都没发生', async () => {
    const onRevoke = vi.fn(async () => undefined);
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<KernelPluginPane plugins={[LOADED]} onRevoke={onRevoke} />);

    await user.click(document.querySelector('[data-kernel-revoke="acme"]') as HTMLElement);
    await user.click(document.querySelector('[data-kernel-revoke-cancel="acme"]') as HTMLElement);

    expect(document.querySelector('[data-kernel-revoke-card="acme"]')).toBeNull();
    expect(onRevoke).not.toHaveBeenCalled();
  });
});

/**
 * **宿主对这一次停用的结论要落到屏幕上。**
 *
 * `restartRequired` 是宿主唯一算得准的那个答案（`wasLoaded || hadPromptDirs`），而
 * 确认卡是在停用**之前**摆的——那时界面手上只有一份可能已经过期的 `loaded` 快照
 * （用户打开插件页之后、点停用之前，后台完全可能刚把这个包装上）。没有这一格，
 * 那个字段就是一条从 core 一路算到 app 却没人读的死链，而本仓已经为
 * 「有实现、有用例、有导出，全仓零调用者」吃过一次亏。
 */
describe('停用之后，宿主说的那句话摆在卡片上', () => {
  /**
   * **走真实那条流程**：点停用时这一行还是「已加载」（否则卡上没有那个按钮），
   * 停用成功之后宿主回灌，同一个 id 的那一行变成「没批过、没装上」——结果卡是
   * 挂在**撤销之后**那个状态上的。用 `rerender` 把这两步都走一遍。
   */
  async function revokeAndRehydrate(outcome: {
    wasLoaded: boolean;
    restartRequired: boolean;
  }): Promise<void> {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const view = render(<KernelPluginPane plugins={[LOADED]} onRevoke={async () => outcome} />);

    await user.click(document.querySelector('[data-kernel-revoke="acme"]') as HTMLElement);
    await user.click(document.querySelector('[data-kernel-revoke-confirm="acme"]') as HTMLElement);
    // 宿主回灌：撤销之后这一行就是「未确认、未装上」。
    view.rerender(<KernelPluginPane plugins={[BASE]} onRevoke={async () => outcome} />);
  }

  it('宿主说要重启就摆出来', async () => {
    await revokeAndRehydrate({ wasLoaded: true, restartRequired: true });

    expect(document.querySelector('[data-kernel-revoked="acme"]')).not.toBeNull();
    expect(document.querySelector('[data-kernel-revoked-restart]')).not.toBeNull();
  });

  /**
   * **不需要重启就别摆那句警告。** 摆了会让下一次真的需要重启时，用户已经学会了
   * 无视这句话——这与 `notice-fields.ts` 记着的那次实测（一屏黄块让人无视整类提示）
   * 是同一条。
   */
  it('宿主说不必重启，就只说撤销本身，不多一句警告', async () => {
    await revokeAndRehydrate({ wasLoaded: false, restartRequired: false });

    const said = document.querySelector('[data-kernel-revoked="acme"]');
    expect(said?.getAttribute('data-kernel-revoked-restart-required')).toBe('false');
    expect(document.querySelector('[data-kernel-revoked-restart]')).toBeNull();
  });

  /**
   * **停用之后又装回来，那条结果就不再描述现状了。**
   *
   * 这是第一版真踩到的：`revoked` 那张表只写不清，于是同一张卡上同时挂着
   * 「已加载至当前进程」和「已撤销该插件的授权……请重新启动 Topos」——对一个与
   * 运行时同权限的包，说了一句关于"它现在到底跑不跑得起来"的假话。
   */
  it('撤销之后重新批准装回来，那条结果就该撤下去', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const outcome = { wasLoaded: true, restartRequired: true };
    const view = render(<KernelPluginPane plugins={[LOADED]} onRevoke={async () => outcome} />);
    await user.click(document.querySelector('[data-kernel-revoke="acme"]') as HTMLElement);
    await user.click(document.querySelector('[data-kernel-revoke-confirm="acme"]') as HTMLElement);
    view.rerender(<KernelPluginPane plugins={[BASE]} onRevoke={async () => outcome} />);
    expect(document.querySelector('[data-kernel-revoked="acme"]')).not.toBeNull();

    // 用户当场又点了「批准并加载」，宿主回灌成「已装上」。
    view.rerender(<KernelPluginPane plugins={[LOADED]} onRevoke={async () => outcome} />);

    expect(document.querySelector('[data-kernel-revoked="acme"]')).toBeNull();
  });
});

describe('回送：撤销走的是它自己那条方法', () => {
  it('删除走 plugin.kernel.remove，并保留宿主的重启结论', async () => {
    const bridge = fakeBridge({
      'plugin.kernel.remove': { id: 'acme', wasLoaded: true, restartRequired: true },
    });

    const outcome = await removeKernelPlugin(bridge, 'acme');

    expect(bridge.calls).toEqual([{ method: 'plugin.kernel.remove', params: { id: 'acme' } }]);
    expect(outcome).toEqual({ wasLoaded: true, restartRequired: true });
  });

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
