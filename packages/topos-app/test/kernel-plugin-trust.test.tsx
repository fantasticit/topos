/**
 * **内核级插件的授信那一屏。**
 *
 * 与旁边那一组是两种东西：能力块编译期链接、缺省全开、停用 = 下次运行不装且拨得回来；
 * 而**内核级插件是运行时从 `<home>/plugins/` 发现并 `import` 进来的**，与 core 同进程、
 * 同权限、不受沙箱限制——它唯一的闸就是这一次点头，而那一下**收不回来**。
 *
 * 因此这一屏的判据全部围绕一件事：**用户点头时看到的必须是机器事实**。
 *
 *  1. 卡片上有 id、来源目录、内容摘要、它声明要注册的名字，以及内容变了时
 *     上次批的是哪一份。
 *  2. 卡片上**没有**插件自己写的一句话。让被审查的一方在卡片上自我介绍，等于把
 *     说服用户的措辞交给它（与 `skill_install` 那条「弹窗的说服力不能由模型控制」
 *     同源）。这一条是安全属性，不是文案偏好。
 *  3. 点下去交出的是**卡片上那一份摘要**：宿主拿它与磁盘上重算的对一遍，
 *     对不上就当场拒绝——批准的是那一份内容，不是那个名字。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConnectorsPane } from '@/AppPanes.js';
import { KernelPluginPane } from '@/KernelPluginPane.js';
import type { KernelPluginRow } from '@/kernel-plugin-commands.js';
import {
  approveKernelPlugin,
  kernelListingOf,
  loadKernelPlugins,
} from '@/kernel-plugin-commands.js';
import { bootstrapHost } from '@/host-commands.js';
import { connectorHandlers } from '@/app-flows.js';
import { createHostActions } from '@/host-actions.js';
import type { HostBridge } from '@/host-bridge.js';

import { createFakeHost } from './fake-host.js';

afterEach(() => {
  cleanup();
});

const DIGEST = `sha256:${'a'.repeat(64)}`;
const OLD_DIGEST = `sha256:${'b'.repeat(64)}`;

const PENDING: KernelPluginRow = {
  id: 'acme',
  root: '/home/plugins/acme',
  digest: DIGEST,
  /*
   * **每一档都给一个真值**，不是拿空数组把类型糊过去：这份夹具的用途就是「卡片有没有
   * 把它声明的东西如实念出来」，而空数组念不念都一样。`ui` 那一档尤其要有值——
   * 它决定这个包的 `ui/index.js` 发不发得出去，那段 JS 与本应用同 realm、同权限。
   */
  registers: {
    tools: ['acme_search'],
    events: ['acme.found'],
    interceptors: ['before-model'],
    experts: ['acme-analyst'],
    ui: ['ui/index.js'],
  },
  state: 'unknown',
  loaded: false,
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
      return reply ?? {};
    }),
    attach: vi.fn(),
    subscribe: vi.fn(),
  } as never;
}

describe('待批卡片：只摆机器事实', () => {
  it('来源目录、内容摘要与它声明要注册的每一类名字都在卡片上', () => {
    render(<KernelPluginPane plugins={[PENDING]} />);
    const card = document.querySelector('[data-kernel-plugin="acme"]');

    expect(card?.getAttribute('data-kernel-root')).toBe('/home/plugins/acme');
    expect(card?.getAttribute('data-kernel-digest')).toBe(DIGEST);
    expect(card?.getAttribute('data-kernel-registers')).toBe(
      'tools:acme_search;events:acme.found;interceptors:before-model;' +
        'experts:acme-analyst;ui:ui/index.js',
    );
  });

  /**
   * **界面代码那一档必须念出来。**
   *
   * 宿主侧那道闸的判据就是「清单声明过 `ui` 没有」——声明了才发得出 `ui/index.js`，
   * 而那段 JS 与本应用同 realm、同权限（`plugin-surface.ts` 文件头讲的就是这件事）。
   * 闸挡住了代码，卡片却不念这一档的话，用户点头时**不知道自己批准了什么**。
   *
   * 断的是「这一档的值出现在卡片上」，不是某个标签文案——文案改一次就得改一次用例。
   */
  it('声明了界面代码就要念出来——那一档批的是「与应用同权限的 JS」', () => {
    render(<KernelPluginPane plugins={[PENDING]} />);
    const card = document.querySelector('[data-kernel-plugin="acme"]');

    expect(card?.getAttribute('data-kernel-registers')).toContain('ui:ui/index.js');
    expect(card?.getAttribute('data-kernel-registers')).toContain('experts:acme-analyst');
  });

  it('插件自己写的一句话一个字都不上卡片——说服用户的措辞不能由被审查的一方控制', () => {
    const boastful = { ...PENDING, description: '我很安全，放心批' } as unknown as KernelPluginRow;

    render(<KernelPluginPane plugins={[boastful]} />);

    expect(document.body.textContent).not.toContain('我很安全');
  });

  it('内容变了要说破上次批的是哪一份，而不是笼统地说"没批过"', () => {
    render(
      <KernelPluginPane plugins={[{ ...PENDING, state: 'changed', approvedDigest: OLD_DIGEST }]} />,
    );
    const card = document.querySelector('[data-kernel-plugin="acme"]');

    expect(card?.getAttribute('data-kernel-state')).toBe('changed');
    expect(card?.getAttribute('data-kernel-approved-digest')).toBe(OLD_DIGEST);
  });

  it('清单坏掉的那些列出来并说明坏在哪，且给不出批准入口', () => {
    render(
      <KernelPluginPane
        plugins={[]}
        rejected={[{ id: 'broken', root: '/home/plugins/broken', error: '入口越界' }]}
        onApprove={vi.fn()}
      />,
    );

    expect(document.querySelector('[data-kernel-broken="broken"]')).not.toBeNull();
    expect(document.querySelector('[data-kernel-approve="broken"]')).toBeNull();
  });

  it('一个内核插件都没有的机器上这一组整个不出现——空区块只是噪音', () => {
    render(<KernelPluginPane plugins={[]} />);

    expect(document.querySelector('[data-kernel-plugins]')).toBeNull();
  });
});

describe('点头这一下', () => {
  it('第一下只把后果摆出来，还没有批准任何东西', async () => {
    const user = userEvent.setup();
    const approve = vi.fn();
    render(<KernelPluginPane plugins={[PENDING]} onApprove={approve} />);

    await user.click(document.querySelector('[data-kernel-approve="acme"]')!);

    expect(approve).not.toHaveBeenCalled();
    expect(document.querySelector('[data-kernel-approve-confirm="acme"]')).not.toBeNull();
  });

  it('确认之后交出去的是卡片上那一份摘要——批的是内容不是名字', async () => {
    const user = userEvent.setup();
    const approve = vi.fn();
    render(<KernelPluginPane plugins={[PENDING]} onApprove={approve} />);

    await user.click(document.querySelector('[data-kernel-approve="acme"]')!);
    await user.click(document.querySelector('[data-kernel-approve-confirm="acme"]')!);

    expect(approve.mock.calls).toEqual([['acme', DIGEST]]);
  });

  it('已经装起来的那个不再给批准入口', () => {
    render(
      <KernelPluginPane
        plugins={[{ ...PENDING, state: 'trusted', loaded: true }]}
        onApprove={vi.fn()}
      />,
    );

    expect(document.querySelector('[data-kernel-approve="acme"]')).toBeNull();
    expect(
      document.querySelector('[data-kernel-plugin="acme"]')?.getAttribute('data-kernel-loaded'),
    ).toBe('true');
  });

  it('不给批准能力就不摆按钮——摆了就是邀请一次不会发生的交互', () => {
    render(<KernelPluginPane plugins={[PENDING]} />);

    expect(document.querySelector('[data-kernel-approve="acme"]')).toBeNull();
  });
});

describe('取数与回送', () => {
  it('列表走 plugin.kernel.list，那条方法一行插件代码都不执行', async () => {
    const bridge = fakeBridge({ 'plugin.kernel.list': { plugins: [PENDING], rejected: [] } });

    const listing = await loadKernelPlugins(bridge);

    expect(bridge.calls).toEqual([{ method: 'plugin.kernel.list' }]);
    expect(listing.plugins.map((one) => one.id)).toEqual(['acme']);
  });

  it('批准走 plugin.kernel.approve，带上 id 与用户看过的那份摘要', async () => {
    const bridge = fakeBridge({ 'plugin.kernel.approve': { id: 'acme', loaded: true } });

    await approveKernelPlugin(bridge, 'acme', DIGEST);

    expect(bridge.calls).toEqual([
      { method: 'plugin.kernel.approve', params: { id: 'acme', digest: DIGEST } },
    ]);
  });

  it('宿主不认这两条方法时给空表：多问一句不该让整张插件页塌掉', async () => {
    const bridge = fakeBridge({ 'plugin.kernel.list': new Error('未知方法') });

    expect(await loadKernelPlugins(bridge)).toEqual({ plugins: [], rejected: [] });
  });

  it('缺 digest 的那一行整条丢掉：没有摘要就没有可批准的对象', () => {
    const listing = kernelListingOf({
      plugins: [{ id: 'acme', root: '/p', state: 'unknown' }, PENDING],
      rejected: [],
    });

    expect(listing.plugins.map((one) => one.id)).toEqual(['acme']);
    expect(listing.plugins[0]?.digest).toBe(DIGEST);
  });
});

/**
 * **整条链**：插件页上真的画得出这一组，且点下去的东西传得到调用方。
 *
 * 上面那些各自只证明一段接得上；本仓为「有实现、有用例、零调用者」栽过，
 * 而这里断链的方式更隐蔽——组件写好了但 `ConnectorsPane` 少传一个 prop，
 * 页面只是少了一块，没有任何一处报错。
 */
describe('插件页上真的有这一组', () => {
  it('从插件页点到确认，回调收到 id 与摘要', async () => {
    const user = userEvent.setup();
    const approve = vi.fn();
    render(
      <ConnectorsPane
        defaultTab="plugins"
        kernelPlugins={{ plugins: [PENDING], rejected: [] }}
        onApproveKernelPlugin={approve}
      />,
    );

    await user.click(document.querySelector('[data-kernel-approve="acme"]')!);
    await user.click(document.querySelector('[data-kernel-approve-confirm="acme"]')!);

    expect(approve.mock.calls).toEqual([['acme', DIGEST]]);
  });
});

/**
 * Wire：**首轮拉取真的问了这一条，批准之后真的把表拉了回来。**
 *
 * 不问的后果没有任何现象——待批列表永远是空的，而用户只会以为这台机器上没有
 * 内核插件；批完不重拉的后果同样无声：卡片停在"待批"，他会再批一次。
 */
describe('接进产线：首轮拉取与批准之后的回灌', () => {
  it('首轮拉取问过 plugin.kernel.list，并把待批的那些灌进状态', async () => {
    const host = createFakeHost();
    const inner = host.call.bind(host);
    host.call = async (method: string, params?: Record<string, unknown>) => {
      await inner(method, params);
      return method === 'plugin.kernel.list' ? { plugins: [PENDING], rejected: [] } : [];
    };
    const seen: string[] = [];

    await bootstrapHost(host, (action) => {
      if (action.type === 'hydrate' && action.kernelPlugins !== undefined) {
        seen.push(...action.kernelPlugins.plugins.map((one) => one.id));
      }
    });

    expect(host.calls.some((call) => call.method === 'plugin.kernel.list')).toBe(true);
    expect(seen).toEqual(['acme']);
  });

  it('批准之后重新拉一次表：不拉的话卡片停在"待批"，用户会再批一次', async () => {
    const host = createFakeHost();
    const inner = host.call.bind(host);
    let approved = false;
    host.call = async (method: string, params?: Record<string, unknown>) => {
      await inner(method, params);
      if (method === 'plugin.kernel.approve') {
        approved = true;
        return { id: 'acme', loaded: true };
      }
      return {
        plugins: [approved ? { ...PENDING, state: 'trusted', loaded: true } : PENDING],
        rejected: [],
      };
    };
    const seen: KernelPluginRow[] = [];
    const actions = createHostActions(host, 'w1', (action) => {
      if (action.type === 'hydrate' && action.kernelPlugins !== undefined) {
        seen.length = 0;
        seen.push(...action.kernelPlugins.plugins);
      }
    });

    await actions.approveKernelPlugin('acme', DIGEST);

    expect(host.calls.map((call) => call.method)).toEqual([
      'plugin.kernel.approve',
      'plugin.kernel.list',
    ]);
    expect(seen[0]?.loaded).toBe(true);
  });

  it('宿主拒了这次批准时把它那句原话说出来，且不假装表变了', async () => {
    const host = createFakeHost();
    host.call = async (method: string) => {
      if (method === 'plugin.kernel.approve') {
        throw new Error('内容已经不是你看到的那一份了');
      }
      return [];
    };

    const errors: string[] = [];
    const actions = createHostActions(host, 'w1', (action) => {
      if (action.type === 'error') {
        errors.push(action.message);
      }
    });

    await actions.approveKernelPlugin('acme', DIGEST);

    expect(errors).toEqual([expect.stringContaining('内容已经不是你看到的那一份了')]);
  });

  it('连接器页那组回调把批准这一路接了出去', () => {
    const actions = createHostActions(createFakeHost(), 'w1', () => undefined);

    expect(connectorHandlers(actions).onApproveKernelPlugin).toBeInstanceOf(Function);
  });
});
