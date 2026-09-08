/**
 * 插件页此前一个能力块都不列——而它们才是这个 agent 的大半个本事（工作项、子代理、
 * 团队、流程、记忆、上下文、产物、技能）。
 *
 * 这里最硬的三条：
 *
 *  1. **两组在界面上分得开**。能力块与运行时装进来的内核级插件同进程、同信任级，
 *     但**那两下不是同一种动作**：这里拨一下可逆（下次运行生效，拨回来就是），
 *     那边点一下不可逆（当场 `import`，ESM 没有卸载）。混成一张表，用户会用对待
 *     前者的随意去点后者。
 *  2. **停不了的那几块不给开关**，而不是给一个点了会失败的开关。
 *  3. **被地基带着关掉的那几块也不给开关**——用户点不出「工作项关着、团队开着」
 *     这种自相矛盾的组合。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { capabilityRowsOf } from '@/features/capabilities/data/capability-commands.js';
import { CapabilityPane } from '@/features/capabilities/ui/CapabilityPane.js';

afterEach(() => {
  cleanup();
});

const WIRE = [
  { id: 'work', packageName: '@topos/plugin-work', enabled: true, selfEnabled: true, requires: [] },
  {
    id: 'subagent',
    packageName: '@topos/plugin-subagent',
    enabled: false,
    selfEnabled: true,
    requires: ['work'],
    blockedBy: 'work',
  },
  {
    id: 'team',
    packageName: '@topos/plugin-team',
    enabled: false,
    selfEnabled: false,
    requires: ['work'],
  },
  {
    id: 'workflow',
    packageName: '@topos/plugin-workflow',
    enabled: true,
    selfEnabled: true,
    requires: ['work'],
    lockedBy: 'TOPOS_WORKFLOW',
  },
  {
    id: 'memory',
    packageName: '@topos/plugin-memory',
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
  it('认得出每一行，缺字段的那些不至于把整张表拖垮', () => {
    const rows = capabilityRowsOf([
      ...WIRE,
      { id: 42 },
      'not an object',
      { id: 'skill', packageName: '@topos/plugin-skill', enabled: true },
    ]);

    expect(rows.map((one) => one.id)).toEqual([
      'work',
      'subagent',
      'team',
      'workflow',
      'memory',
      'skill',
    ]);
    expect(rows.find((one) => one.id === 'subagent')?.blockedBy).toBe('work');
    /*
     * **老宿主不回 `selfEnabled` 时按"开着"算。** 反过来（缺省当关）的后果是：
     * 一台一切正常的机器上，八块全被画成"用户自己关掉的"，而开关摆的是「启用」
     * ——点下去只是把一条本来就不存在的停用记录删掉，界面上什么都不变。
     */
    expect(rows.find((one) => one.id === 'skill')?.selfEnabled).toBe(true);
  });

  it('宿主不认识 capability.list 时给空表——那一栏空着，别的什么都不该受影响', () => {
    expect(capabilityRowsOf(undefined)).toEqual([]);
  });
});

describe('能力块列表', () => {
  it('每一块画一行，且都标着自己是哪个包——用户要拿这个词去搜、去写配置', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    expect(
      [...document.querySelectorAll('[data-capability]')].map((one) =>
        one.getAttribute('data-capability-package'),
      ),
    ).toEqual([
      '@topos/plugin-work',
      '@topos/plugin-subagent',
      '@topos/plugin-team',
      '@topos/plugin-workflow',
      '@topos/plugin-memory',
    ]);
  });

  /**
   * **裁决二**：与内核级插件分开标。两者的卡片长得再像，那两下也不是同一种动作——
   * 一个是可来回拨的偏好，一个是点下去就收不回来的授信。
   */
  it('这一组标成能力块，而不是内核插件那一类', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    const kinds = [...document.querySelectorAll('[data-connector-card]')].map((one) =>
      one.getAttribute('data-connector-kind'),
    );
    expect(new Set(kinds)).toEqual(new Set(['capability']));
  });

  it('拨掉一块时把标识与目标状态原样交出去', async () => {
    const user = userEvent.setup();
    const set = vi.fn();
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={set} />);

    await user.click(document.querySelector('[data-capability-toggle="work"]')!);

    expect(set.mock.calls).toEqual([['work', false]]);
  });

  it('自己那一档是关着的，点一下是开回来', async () => {
    const user = userEvent.setup();
    const set = vi.fn();
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={set} />);

    await user.click(document.querySelector('[data-capability-toggle="team"]')!);

    expect(set.mock.calls).toEqual([['team', true]]);
  });

  it('钉死的那一块根本不给开关，但说得出为什么', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={() => undefined} />);

    expect(document.querySelector('[data-capability-toggle="memory"]')).toBeNull();
    expect(rowOf('memory')?.getAttribute('data-capability-pinned')).toBe('true');
  });

  it('被地基带着关掉的那一块不给开关，并指出是被谁带的', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={() => undefined} />);

    expect(document.querySelector('[data-capability-toggle="subagent"]')).toBeNull();
    expect(rowOf('subagent')?.getAttribute('data-capability-blocked-by')).toBe('work');
  });

  it('由环境变量锁住的那一块不给开关，并指出是哪个变量', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={() => undefined} />);

    expect(document.querySelector('[data-capability-toggle="workflow"]')).toBeNull();
    expect(rowOf('workflow')?.getAttribute('data-capability-locked-by')).toBe('TOPOS_WORKFLOW');
  });

  /**
   * **裁决一**：停用是**下次运行生效**。本轮的工具表与团章在 `createAgent` 那一刻
   * 就定死了，中途热插会让「模型可见即已记录」当场断掉（与 `teamAdmin.select` 同源）。
   * 界面必须把这件事说出来，否则用户会以为正在跑的这一轮已经换了装配。
   */
  it('整组标着「下次运行生效」——不说的话用户会以为当场换了装配', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    expect(
      document.querySelector('[data-capability-scope]')?.getAttribute('data-capability-scope'),
    ).toBe('next-run');
  });

  it('连接器标明即时启停，其余能力仍按下一次运行切换', () => {
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([
          ...WIRE,
          {
            id: 'connectors',
            packageName: '@topos/plugin-assistant-channels',
            enabled: true,
            selfEnabled: true,
            requires: [],
          },
        ])}
      />,
    );

    expect(rowOf('connectors')?.getAttribute('data-capability-effect')).toBe('immediate');
    expect(rowOf('work')?.getAttribute('data-capability-effect')).toBe('next-run');
  });

  it('不给开关的回调时一个开关都不摆——摆了就是邀请一次不会发生的交互', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    expect(document.querySelectorAll('[data-capability-toggle]').length).toBe(0);
  });

  /**
   * **这一组要有一个念得出来的名字。**
   *
   * 三处文案（`topos-host/src/summon.ts` 那道召唤闸、图像那两个包的端点失败）都在
   * 把用户往「这一组」指。指路要指到界面上**真有的那个位置**
   * （`rules/user-facing-copy.md`）——而在这条用例之前，这一组是一个没有任何标题
   * 文字的 `<section>`：旁边的内核级插件那一组有组头（`KernelPluginPane` 的
   * `groupTitle`），这一组没有，于是它在屏幕上读起来像是上一组的续篇。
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

/**
 * **要模型的那几块：卡片上直接选，别让用户去另一个页面找。**
 *
 * 这一组取代了从前的 `vision-model-pick.test.tsx` 与 `image-gen-model-pick.test.tsx`
 * ——那两份测的是「设置 → 模型」每张档案卡右下角那两枚图标（「设为视觉模型」
 * 「设为生图模型」）。那种画法把一条**指派**画成了模型档案的属性，于是能力的开关在
 * 这一页、能力用哪个模型在另一页。
 *
 * 三条判据：
 *
 *  1. **一块能力声明了几个槽就摆几个下拉**，界面不认识「图像」这两个字；
 *  2. **选中的那个要显示出来**，否则用户看不出自己配过没有；
 *  3. **改一下真的报出去**（哪一块、哪一格、指到哪），而且**清得掉**——指派是一次
 *     授权（把图发给谁、由谁计费），只能设不能取消的话用户回不到"没配过"。
 */
describe('要模型的那几块', () => {
  const imageRow = (profileId: string | null, needsConfig?: string) =>
    capabilityRowsOf([
      {
        id: 'image-understanding',
        packageName: '@topos/plugin-image-understanding',
        enabled: true,
        selfEnabled: true,
        requires: [],
        models: [
          {
            key: 'topos.image-understanding',
            label: '图像理解模型',
            hint: '被查看的图片会发送到该模型档案配置的端点。',
            requirements: {
              anyOf: [
                {
                  purpose: 'chat',
                  inputModalities: ['image'],
                  outputModalities: ['text'],
                },
              ],
            },
            profileId,
          },
        ],
        ...(needsConfig === undefined ? {} : { needsConfig }),
      },
    ]);

  const MODELS = [
    {
      id: 'p1',
      channelId: 'c1',
      channelDisplayName: '视觉渠道',
      displayName: '甲端点',
      remoteModelId: 'qwen-vl',
      purpose: 'chat' as const,
      inputModalities: ['text', 'image'] as const,
      outputModalities: ['text'] as const,
      defaults: { purpose: 'chat' },
      references: [],
    },
    {
      id: 'p2',
      channelId: 'c2',
      channelDisplayName: '云端渠道',
      displayName: '乙端点',
      remoteModelId: 'gpt-4o',
      purpose: 'chat' as const,
      inputModalities: ['text', 'image'] as const,
      outputModalities: ['text'] as const,
      defaults: { purpose: 'chat' },
      references: [],
    },
    {
      id: 'p3',
      channelId: 'c2',
      channelDisplayName: '云端渠道',
      displayName: '向量端点',
      remoteModelId: 'text-embedding',
      purpose: 'embedding' as const,
      inputModalities: ['text'] as const,
      outputModalities: ['text'] as const,
      defaults: { purpose: 'embedding', dimensions: 768 },
      references: [],
    },
    {
      id: 'p4',
      channelId: 'c2',
      channelDisplayName: '云端渠道',
      displayName: '缺少凭据',
      remoteModelId: 'vision-without-key',
      purpose: 'chat' as const,
      inputModalities: ['text', 'image'] as const,
      outputModalities: ['text'] as const,
      defaults: { purpose: 'chat' },
      references: [],
      available: false,
    },
  ];

  it('没指派模型时，这一行明说还缺什么', () => {
    render(
      <CapabilityPane
        capabilities={imageRow(
          null,
          '尚未指定「图像理解模型」，相应功能不会出现。请在本卡片中选择一个模型档案。',
        )}
        models={MODELS}
      />,
    );

    const note = document.querySelector('[data-capability-needs-config]');
    expect(note?.textContent).toContain('已启用');
    expect(note?.textContent).toContain('模型档案');
  });

  it('配好之后不再提配置的事——那句话会变成噪音', () => {
    render(<CapabilityPane capabilities={imageRow('p1')} models={MODELS} />);

    expect(document.querySelector('[data-capability-needs-config]')).toBeNull();
  });

  /**
   * **下拉就摆在这张卡上**，而且它知道现在选的是谁。判据落在那个 `data-` 标记上而不是
   * 显示出来的文字：后者是 antd 的渲染细节，改一次组件库版本就得改一次用例。
   */
  it('卡片上摆着这一块自己那格下拉，并标出当前选中的档案', () => {
    render(<CapabilityPane capabilities={imageRow('p2')} models={MODELS} />);

    expect(
      document
        .querySelector('[data-capability-model-slot="topos.image-understanding"]')
        ?.querySelector('[data-capability-model-current]')
        ?.getAttribute('data-capability-model-current'),
    ).toBe('p2');
  });

  it('迁移后的不兼容指派显示模型别名，但不重新进入可选列表', async () => {
    render(
      <CapabilityPane capabilities={imageRow('p3')} models={MODELS} onSetModel={() => undefined} />,
    );

    const select = document.querySelector('[data-capability-model-select]') as Element;
    expect(select.querySelector('.ant-select-content')?.textContent).toContain('向量端点');
    expect(document.querySelector('[data-capability-model-incompatible]')).not.toBeNull();

    await userEvent.click(select.querySelector('[role="combobox"]') as Element);
    const unavailable = [...document.querySelectorAll('.ant-select-item-option')].find(
      (one) => one.textContent === '向量端点',
    );
    expect(unavailable?.classList.contains('ant-select-item-option-disabled')).toBe(true);
  });

  /**
   * **改一下要报出「哪一块、哪一格、指到哪」三样。** 少任何一样，宿主那边就得猜——
   * 而猜错的现象是用户为甲配的模型落到了乙头上，两块都真实存在、都不报错。
   */
  it('选一个之后把三样都报出去', async () => {
    const onSetModel = vi.fn();
    render(
      <CapabilityPane capabilities={imageRow(null)} models={MODELS} onSetModel={onSetModel} />,
    );

    await userEvent.click(
      document.querySelector('[data-capability-model-select] [role="combobox"]') as Element,
    );
    await userEvent.click(
      [...document.querySelectorAll('.ant-select-item-option')].find(
        (one) => one.textContent === '乙端点',
      ) as Element,
    );

    expect(onSetModel).toHaveBeenCalledWith(
      'image-understanding',
      'topos.image-understanding',
      'p2',
    );
  });

  it('下拉只列出满足该槽位用途与模态的模型', async () => {
    render(
      <CapabilityPane capabilities={imageRow(null)} models={MODELS} onSetModel={() => undefined} />,
    );

    await userEvent.click(
      document.querySelector('[data-capability-model-select] [role="combobox"]') as Element,
    );

    expect(document.querySelectorAll('.ant-select-item-option')).toHaveLength(2);
  });

  /** 不给回调即**不给改**：摆一个点了什么都不会发生的下拉比没有它更糟。 */
  it('宿主没给这条动作时下拉是停用的', () => {
    render(<CapabilityPane capabilities={imageRow('p1')} models={MODELS} />);

    expect(
      document.querySelector('[data-capability-model-select] input')?.hasAttribute('disabled'),
    ).toBe(true);
  });

  /** 没有模型槽的块整栏不出现——那一栏对它们没有任何意义。 */
  it('不要模型的块不摆这一栏', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    expect(document.querySelector('[data-capability-models]')).toBeNull();
  });
});
