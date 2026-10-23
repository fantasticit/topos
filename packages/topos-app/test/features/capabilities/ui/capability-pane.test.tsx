/**
 * 插件页此前一个能力块都不列——而它们才是这个 agent 的大半个本事（各类派生运行、
 * 协作与注入式上下文、产物、扩展能力）。
 *
 * 这里最硬的三条：
 *
 *  1. **两组在界面上分得开**。能力块与运行时装进来的内核级插件同进程、同信任级，
 *     但**那两下不是同一种动作**：这里拨一下可逆（下次运行生效，拨回来就是），
 *     那边点一下不可逆（当场 `import`，ESM 没有卸载）。混成一张表，用户会用对待
 *     前者的随意去点后者。
 *  2. **停不了的那几块不给开关**，而不是给一个点了会失败的开关。
 *  3. **被地基带着关掉的那几块也不给开关**——用户点不出「条目关着、团队开着」
 *     这种自相矛盾的组合。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { flatCapabilityRowsOf as capabilityRowsOf } from '../../../plugin-list-wire.js';
import type { PluginConfigEntry } from '@/features/capabilities/data/index.js';
import { CapabilityPane } from '@/features/capabilities/ui/CapabilityPane.js';

afterEach(() => {
  cleanup();
});

const MODEL_BACKED = {
  id: 'model-backed',
  packageName: '@fixture/model-backed',
  enabled: true,
  selfEnabled: true,
  models: [
    {
      key: 'fixture.model',
      label: '处理模型',
      requirements: { anyOf: [{ purpose: 'chat' }] },
      profileId: null,
    },
  ],
};

const MODEL_BACKED_ENTRY: PluginConfigEntry = {
  pluginId: '@fixture/model-backed',
  title: '模型夹具',
  settings: null,
  models: [],
  capability: null,
  active: true,
};

function entriesOf(entry: PluginConfigEntry): ReadonlyMap<string, PluginConfigEntry> {
  return new Map([[entry.pluginId, entry]]);
}

const WIRE = [
  {
    id: 'fixture-foundation',
    packageName: '@fixture/plugin-foundation',
    enabled: true,
    selfEnabled: true,
    requires: [],
  },
  {
    id: 'fixture-dependent',
    packageName: '@fixture/plugin-dependent',
    enabled: false,
    selfEnabled: true,
    requires: ['fixture-foundation'],
    blockedBy: 'fixture-foundation',
  },
  {
    id: 'fixture-roster',
    packageName: '@fixture/plugin-roster',
    enabled: false,
    selfEnabled: false,
    requires: ['fixture-foundation'],
  },
  {
    id: 'fixture-locked',
    packageName: '@fixture/plugin-locked',
    title: '受管能力',
    description: '由部署策略统一管理的扩展能力。',
    enabled: true,
    selfEnabled: true,
    requires: ['fixture-foundation'],
    lockedBy: 'TOPOS_FIXTURE_LOCKED',
  },
  {
    id: 'fixture-pinned',
    packageName: '@fixture/plugin-pinned',
    enabled: true,
    selfEnabled: true,
    requires: [],
    pinned: '这个宿主的产品形态本身。',
  },
];

function rowOf(id: string): Element | null {
  return document.querySelector(`[data-capability="${id}"]`);
}

describe('宿主发来的能力块清单', () => {
  it('保留插件声明的身份与生效语义，不要求 App 认识插件标识', () => {
    const [row] = capabilityRowsOf([
      {
        id: 'third-party-fixture',
        packageName: '@fixture/plugin',
        title: '第三方能力',
        description: '由插件清单提供的说明。',
        icon: { kind: 'symbol', name: 'brain' },
        activation: 'immediate',
        activationDescription: '更改立即应用到当前运行。',
        enabled: true,
        selfEnabled: true,
        requires: [],
      },
    ]);

    expect(row).toMatchObject({
      title: '第三方能力',
      description: '由插件清单提供的说明。',
      icon: { kind: 'symbol', name: 'brain' },
      activation: 'immediate',
      activationDescription: '更改立即应用到当前运行。',
    });
  });

  it('认得出每一行，缺字段的那些不至于把整张表拖垮', () => {
    const rows = capabilityRowsOf([
      ...WIRE,
      { id: 42 },
      'not an object',
      { id: 'fixture', packageName: '@fixture/plugin', enabled: true },
    ]);

    expect(rows.map((one) => one.id)).toEqual([
      'fixture-foundation',
      'fixture-dependent',
      'fixture-roster',
      'fixture-locked',
      'fixture-pinned',
      'fixture',
    ]);
    expect(rows.find((one) => one.id === 'fixture-dependent')?.blockedBy).toBe(
      'fixture-foundation',
    );
    /*
     * **老宿主不回 `selfEnabled` 时按"开着"算。** 反过来（缺省当关）的后果是：
     * 一台一切正常的机器上，八块全被画成"用户自己关掉的"，而开关摆的是「启用」
     * ——点下去只是把一条本来就不存在的停用记录删掉，界面上什么都不变。
     */
    expect(rows.find((one) => one.id === 'fixture')?.selfEnabled).toBe(true);
  });

  it('宿主不答 plugin.list 时给空表——那一栏空着，别的什么都不该受影响', () => {
    expect(capabilityRowsOf(undefined)).toEqual([]);
  });
});

describe('能力块列表', () => {
  it('直接渲染陌生插件声明的标题、说明、图标与生效语义', () => {
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([
          {
            id: 'third-party-fixture',
            packageName: '@fixture/plugin',
            title: '第三方能力',
            description: '由插件清单提供的说明。',
            icon: { kind: 'symbol', name: 'brain' },
            activation: 'immediate',
            activationDescription: '更改立即应用到当前运行。',
            enabled: true,
            selfEnabled: true,
            requires: [],
          },
        ])}
      />,
    );

    expect(rowOf('third-party-fixture')?.textContent).toContain('第三方能力');
    expect(rowOf('third-party-fixture')?.textContent).toContain('由插件清单提供的说明。');
    expect(rowOf('third-party-fixture')?.textContent).toContain('更改立即应用到当前运行。');
    expect(
      rowOf('third-party-fixture')
        ?.querySelector('[data-capability-glyph]')
        ?.getAttribute('data-capability-glyph'),
    ).toBe('brain');
  });

  it('每一块画一行，包名只留在机器属性上', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    expect(document.querySelector('[data-capability-list]')?.getAttribute('role')).toBe('list');
    expect(
      [...document.querySelectorAll('[data-capability]')].map((one) =>
        one.getAttribute('data-capability-package'),
      ),
    ).toEqual([
      '@fixture/plugin-foundation',
      '@fixture/plugin-dependent',
      '@fixture/plugin-roster',
      '@fixture/plugin-locked',
      '@fixture/plugin-pinned',
    ]);
    expect(
      [...document.querySelectorAll('[data-capability]')].every(
        (one) => one.getAttribute('role') === 'listitem',
      ),
    ).toBe(true);
  });

  /** 用户 2026-10-15 裁决（取代 S-APP-37 的四档）：一级键需要配置 → 可以配置 → 无配置项，二级键可开关 → 固定。 */
  it('需要配置的排在最前，其余无配置入口者按可开关、固定启用稳定排序', () => {
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([
          {
            id: 'fixed-first',
            packageName: '@fixture/fixed-first',
            enabled: true,
            selfEnabled: true,
            pinned: '产品形态本身。',
          },
          {
            id: 'ordinary-first',
            packageName: '@fixture/ordinary-first',
            enabled: true,
            selfEnabled: true,
          },
          {
            id: 'config-first',
            packageName: '@fixture/config-first',
            enabled: true,
            selfEnabled: true,
            needsConfig: '尚未完成配置。',
          },
          {
            id: 'ordinary-second',
            packageName: '@fixture/ordinary-second',
            enabled: true,
            selfEnabled: true,
          },
          {
            id: 'config-fixed',
            packageName: '@fixture/config-fixed',
            enabled: true,
            selfEnabled: true,
            pinned: '产品形态本身。',
            needsConfig: '尚未完成配置。',
          },
          {
            id: 'fixed-second',
            packageName: '@fixture/fixed-second',
            enabled: true,
            selfEnabled: true,
            requiredBy: ['@fixture/fixed-first'],
          },
        ])}
      />,
    );

    expect(
      [...document.querySelectorAll('[data-capability]')].map((row) =>
        row.getAttribute('data-capability'),
      ),
    ).toEqual([
      'config-first',
      'config-fixed',
      'ordinary-first',
      'ordinary-second',
      'fixed-first',
      'fixed-second',
    ]);
  });

  it('有配置入口的插件排在无配置项的插件之前，待配置者又在它们之前', () => {
    const entry = (id: string): PluginConfigEntry => ({
      ...MODEL_BACKED_ENTRY,
      pluginId: `@fixture/${id}`,
    });
    const plain = (id: string) => ({
      id,
      packageName: `@fixture/${id}`,
      enabled: true,
      selfEnabled: true,
    });
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([
          plain('plain'),
          plain('configurable'),
          { ...plain('pending'), needsConfig: '尚未完成配置。' },
        ])}
        configEntries={
          new Map([
            ['@fixture/configurable', entry('configurable')],
            ['@fixture/pending', entry('pending')],
          ])
        }
        onOpenConfig={() => undefined}
      />,
    );

    expect(
      [...document.querySelectorAll('[data-capability]')].map((one) =>
        one.getAttribute('data-capability'),
      ),
    ).toEqual(['pending', 'configurable', 'plain']);
  });

  it('「配置」入口与启停状态共用每行末端动作区，且是动作区最后一项', () => {
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([MODEL_BACKED])}
        models={[]}
        onSetEnabled={() => undefined}
        configEntries={entriesOf(MODEL_BACKED_ENTRY)}
        onOpenConfig={() => undefined}
      />,
    );

    const row = rowOf('model-backed');
    const actions = row?.querySelector('[data-capability-actions]');
    const open = row?.querySelector('[data-plugin-config-open]');
    expect(actions?.contains(open ?? null)).toBe(true);
    expect(actions?.contains(row?.querySelector('[data-capability-toggle]') ?? null)).toBe(true);
    expect(actions?.lastElementChild).toBe(open);
    expect(row?.lastElementChild).toBe(actions);
  });

  it('点「配置」报出插件 id；旧的三个入口与弹窗不再存在', async () => {
    const onOpenConfig = vi.fn();
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([MODEL_BACKED])}
        models={[]}
        configEntries={entriesOf(MODEL_BACKED_ENTRY)}
        onOpenConfig={onOpenConfig}
      />,
    );

    await userEvent.click(document.querySelector('[data-plugin-config-open]') as Element);

    expect(onOpenConfig).toHaveBeenCalledTimes(1);
    expect(onOpenConfig).toHaveBeenCalledWith('@fixture/model-backed');
    expect(document.querySelectorAll('[data-plugin-config-open]')).toHaveLength(1);
    expect(document.querySelector('[data-capability-model-config]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('没有配置入口的插件照常占一行，不摆按钮', () => {
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([MODEL_BACKED])}
        onSetEnabled={() => undefined}
        configEntries={new Map()}
        onOpenConfig={() => undefined}
      />,
    );

    expect(rowOf('model-backed')).not.toBeNull();
    expect(document.querySelector('[data-plugin-config-open]')).toBeNull();
  });

  it('宿主没给进入二级页的回调：不摆一个点了没反应的按钮', () => {
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([MODEL_BACKED])}
        configEntries={entriesOf(MODEL_BACKED_ENTRY)}
      />,
    );

    expect(document.querySelector('[data-plugin-config-open]')).toBeNull();
  });

  it('插件未启用：按钮禁用，原因对辅助技术可读，点击不进入', async () => {
    const onOpenConfig = vi.fn();
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([MODEL_BACKED])}
        configEntries={entriesOf({ ...MODEL_BACKED_ENTRY, active: false })}
        onOpenConfig={onOpenConfig}
      />,
    );
    const button = document.querySelector('[data-plugin-config-open]') as HTMLButtonElement;

    expect(button.disabled).toBe(true);
    const reason = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect((reason?.textContent ?? '').length).toBeGreaterThan(0);
    await userEvent.click(button);
    expect(onOpenConfig).not.toHaveBeenCalled();
  });

  it('没指派模型时这一行明说还缺什么；配好之后不再提', () => {
    const { rerender } = render(
      <CapabilityPane
        capabilities={capabilityRowsOf([
          { ...MODEL_BACKED, needsConfig: '尚未指定「处理模型」。' },
        ])}
      />,
    );
    expect(document.querySelector('[data-capability-needs-config]')).not.toBeNull();

    rerender(<CapabilityPane capabilities={capabilityRowsOf([MODEL_BACKED])} />);
    expect(document.querySelector('[data-capability-needs-config]')).toBeNull();
  });

  it('卡片只展示当前模型摘要，不展开选择器；没有模型槽的块不摆摘要', () => {
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([
          MODEL_BACKED,
          { id: 'plain', packageName: '@fixture/plain', enabled: true, selfEnabled: true },
        ])}
      />,
    );

    expect(document.querySelector('[data-capability-model-select]')).toBeNull();
    expect(rowOf('model-backed')?.querySelector('[data-capability-model-summary]')).not.toBeNull();
    expect(rowOf('plain')?.querySelector('[data-capability-model-summary]')).toBeNull();
  });

  /** S-APP-29（design §23.27）：卡面只用清单显示名，包名与能力键是内部标识，不上屏。 */
  it('卡面上不出现插件包名或能力键', () => {
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf(
          WIRE.map((row) => ({ ...row, title: `显示名-${row.id.length}` })),
        )}
      />,
    );

    for (const card of document.querySelectorAll('[data-capability]')) {
      const text = card.textContent ?? '';
      expect(text).not.toContain(card.getAttribute('data-capability-package') ?? '\u0000');
      expect(text).not.toContain(card.getAttribute('data-capability') ?? '\u0000');
    }
  });

  /**
   * **裁决二**：与内核级插件分开标。两者的卡片长得再像，那两下也不是同一种动作——
   * 一个是可来回拨的偏好，一个是点下去就收不回来的授信。
   */
  it('这一组标成能力块，而不是内核插件那一类', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    const kinds = [...document.querySelectorAll('[data-capability-card]')].map((one) =>
      one.getAttribute('data-connector-kind'),
    );
    expect(new Set(kinds)).toEqual(new Set(['capability']));
  });

  it('拨掉一块时把插件标识与目标状态原样交出去', async () => {
    const user = userEvent.setup();
    const set = vi.fn();
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={set} />);

    await user.click(document.querySelector('[data-capability-toggle="fixture-foundation"]')!);

    expect(set.mock.calls).toEqual([['@fixture/plugin-foundation', false]]);
  });

  it('允许更改的条目用开关暴露当前状态', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={() => undefined} />);

    const toggle = document.querySelector('[data-capability-toggle="fixture-foundation"]');
    expect(toggle?.getAttribute('role')).toBe('switch');
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    expect(toggle?.getAttribute('aria-label')).toBe('「未命名插件」启用状态');
  });

  it('切换尚未完成时锁住命中区，避免重复提交', async () => {
    const user = userEvent.setup();
    let finish: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const set = vi.fn(() => pending);
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={set} />);

    const target = document.querySelector<HTMLElement>(
      '[data-capability-toggle-target="fixture-foundation"]',
    )!;
    await user.click(target);

    expect(
      (document.querySelector('[data-capability-toggle="fixture-foundation"]') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await user.click(target);
    expect(set).toHaveBeenCalledTimes(1);

    finish?.();
  });

  it('自己那一档是关着的，点一下是开回来', async () => {
    const user = userEvent.setup();
    const set = vi.fn();
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={set} />);

    await user.click(document.querySelector('[data-capability-toggle="fixture-roster"]')!);

    expect(set.mock.calls).toEqual([['@fixture/plugin-roster', true]]);
  });

  /** design §23.27：钉死项的必需依赖复用锁定态，不给开关、说出被哪个必备插件钉住（显示名，不吐标识）。 */
  it('被必备插件依赖的那一块不给开关，原因里是必备插件的显示名而不是标识', () => {
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([
          {
            id: 'fixture-base',
            packageName: '@fixture/plugin-base',
            title: '地基显示名',
            enabled: true,
            selfEnabled: true,
            requiredBy: ['@fixture/plugin-keeper'],
          },
          {
            id: 'fixture-keeper',
            packageName: '@fixture/plugin-keeper',
            title: '必备显示名',
            enabled: true,
            selfEnabled: true,
            pinned: '产品形态本身。',
          },
        ])}
        onSetEnabled={() => undefined}
      />,
    );

    const card = rowOf('fixture-base');
    expect(card?.getAttribute('data-capability-required-by')).toBe('true');
    expect(card?.querySelector('[data-capability-toggle]')).toBeNull();
    const reason = card?.querySelector('[data-capability-reason="required-by"]')?.textContent ?? '';
    expect(reason).toContain('必备显示名');
    expect(reason).not.toContain('@fixture/plugin-keeper');
  });

  it('钉死的那一块根本不给开关，但说得出为什么', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={() => undefined} />);

    expect(document.querySelector('[data-capability-toggle="fixture-pinned"]')).toBeNull();
    expect(rowOf('fixture-pinned')?.getAttribute('data-capability-pinned')).toBe('true');
    expect(rowOf('fixture-pinned')?.textContent).toContain('这个宿主的产品形态本身。');
    expect(rowOf('fixture-pinned')?.querySelector('[tabindex="0"]')).not.toBeNull();
  });

  it('被地基带着关掉的那一块不给开关，并指出是被谁带的', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={() => undefined} />);

    expect(document.querySelector('[data-capability-toggle="fixture-dependent"]')).toBeNull();
    expect(rowOf('fixture-dependent')?.getAttribute('data-capability-blocked-by')).toBe(
      'fixture-foundation',
    );
    expect(rowOf('fixture-dependent')?.querySelector('[data-capability-footer]')).toBeNull();
  });

  it('由环境变量锁住的那一块不给开关，并指出是哪个变量', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={() => undefined} />);

    expect(document.querySelector('[data-capability-toggle="fixture-locked"]')).toBeNull();
    expect(rowOf('fixture-locked')?.getAttribute('data-capability-locked-by')).toBe(
      'TOPOS_FIXTURE_LOCKED',
    );
  });

  /**
   * **裁决一**：停用是**下次运行生效**。本轮的工具表与团章在 `createAgent` 那一刻
   * 就定死了，中途热插会让「模型可见即已记录」当场断掉（与召唤选择同源）。
   * 界面必须把这件事说出来，否则用户会以为正在跑的这一轮已经换了装配。
   */
  it('整组标着「下次运行生效」——不说的话用户会以为当场换了装配', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    expect(
      document.querySelector('[data-capability-scope]')?.getAttribute('data-capability-scope'),
    ).toBe('next-run');
  });

  it('按宿主声明标明即时启停，其余能力仍按下一次运行切换', () => {
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([
          ...WIRE,
          {
            id: 'live-sync',
            packageName: '@fixture/live-sync',
            enabled: true,
            selfEnabled: true,
            requires: [],
            activation: 'immediate',
            activationDescription: '更改立即生效。',
          },
          {
            id: 'live-overlay',
            packageName: '@fixture/live-overlay',
            enabled: true,
            selfEnabled: true,
            requires: [],
            activation: 'immediate',
            activationDescription: '更改立即生效。',
          },
        ])}
      />,
    );

    expect(rowOf('live-sync')?.getAttribute('data-capability-effect')).toBe('immediate');
    expect(rowOf('live-overlay')?.getAttribute('data-capability-effect')).toBe('immediate');
    expect(rowOf('fixture-foundation')?.getAttribute('data-capability-effect')).toBe('next-run');
  });

  it('不给开关的回调时一个开关都不摆——摆了就是邀请一次不会发生的交互', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    expect(document.querySelectorAll('[data-capability-toggle]').length).toBe(0);
  });

  /**
   * **这一组要有一个念得出来的名字。**
   *
   * 多处失败文案会把用户往「这一组」指。指路要指到界面上**真有的那个位置**
   * （`control/rules/user-facing-copy.md`）——而在这条用例之前，这一组是一个没有任何标题
   * 文字的 `<section>`：旁边那一组有组头，这一组没有，于是它在屏幕上读起来像是
   * 上一组的续篇。
   *
   * **断的是结构不是措辞**：有没有那个组头、它是不是空的。改写标题不会误红，
   * 把标题整个删掉（三处指路当场变成死路）才红。
   */
  it('整组带一个非空的组头——三处文案都在往这里指，它必须在屏幕上有名字', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    const head = document.querySelector('[data-capability-group] [data-capability-group-title]');
    expect(head).not.toBeNull();
    expect((head?.textContent ?? '').trim()).not.toBe('');
  });

  /** 一块都没有时也得有组头：空表也要说得出这一栏是什么，否则那是一片没有主人的空白。 */
  it('一块能力都没有时组头照样在', () => {
    render(<CapabilityPane capabilities={[]} />);

    expect(
      document.querySelector('[data-capability-group] [data-capability-group-title]'),
    ).not.toBeNull();
  });
});
