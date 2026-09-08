import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { capabilityRowsOf } from '@/features/capabilities/data/capability-commands.js';
import { CapabilityPane } from '@/features/capabilities/ui/CapabilityPane.js';

afterEach(() => {
  cleanup();
});

/**
 * **要模型的那几块：入口留在卡片上，选择集中在同一个配置弹窗。**
 *
 * 这一组取代了从前的 `vision-model-pick.test.tsx` 与 `image-gen-model-pick.test.tsx`
 * ——那两份测的是「设置 → 模型」每张档案卡右下角那两枚图标（「设为视觉模型」
 * 「设为生图模型」）。那种画法把一条**指派**画成了模型档案的属性，于是能力的开关在
 * 这一页、能力用哪个模型在另一页。
 *
 * 三条判据：
 *
 *  1. **一块能力声明了几个槽就在同一弹窗摆几个下拉**，界面不认识「图像」这两个字；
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
   * 卡片只留配置入口与当前摘要，避免槽位数量把卡片撑成不同高度。真正的下拉在用户
   * 明确进入配置后出现。
   */
  it('卡片展示当前配置摘要，进入配置前不展开下拉', () => {
    render(<CapabilityPane capabilities={imageRow('p2')} models={MODELS} />);

    expect(document.querySelector('[data-capability-model-select]')).toBeNull();
    expect(
      document.querySelector('[data-capability-model-summary]')?.getAttribute('data-model-count'),
    ).toBe('1');
    expect(
      document.querySelector('[data-capability-model-config="image-understanding"]'),
    ).not.toBeNull();
  });

  it('同一插件的多个模型槽集中在一个配置弹窗', async () => {
    const row = imageRow(null)[0];
    if (row === undefined) {
      throw new Error('测试夹具缺少能力块');
    }
    render(
      <CapabilityPane
        capabilities={[
          {
            ...row,
            models: [
              ...(row.models ?? []),
              {
                key: 'topos.image-secondary',
                label: '备用图像模型',
                requirements: {
                  anyOf: [
                    {
                      purpose: 'chat',
                      inputModalities: ['image'],
                      outputModalities: ['text'],
                    },
                  ],
                },
                profileId: 'p1',
              },
            ],
          },
        ]}
        models={MODELS}
        onSetModel={() => true}
      />,
    );

    await userEvent.click(
      document.querySelector('[data-capability-model-config="image-understanding"]') as Element,
    );

    expect(document.querySelectorAll('[data-capability-model-dialog]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-capability-model-slot]')).toHaveLength(2);
  });

  it('迁移后的不兼容指派显示模型别名，但不重新进入可选列表', async () => {
    render(
      <CapabilityPane capabilities={imageRow('p3')} models={MODELS} onSetModel={() => true} />,
    );

    await userEvent.click(
      document.querySelector('[data-capability-model-config="image-understanding"]') as Element,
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
   * **保存时要报出「哪一块、哪一格、指到哪」三样。** 少任何一样，宿主那边就得猜——
   * 而猜错的现象是用户为甲配的模型落到了乙头上，两块都真实存在、都不报错。
   */
  it('选择后等待保存，再把三样都报出去', async () => {
    const onSetModel = vi.fn(() => true);
    render(
      <CapabilityPane capabilities={imageRow(null)} models={MODELS} onSetModel={onSetModel} />,
    );

    await userEvent.click(
      document.querySelector('[data-capability-model-config="image-understanding"]') as Element,
    );
    await userEvent.click(
      document.querySelector('[data-capability-model-select] [role="combobox"]') as Element,
    );
    await userEvent.click(
      [...document.querySelectorAll('.ant-select-item-option')].find(
        (one) => one.textContent === '乙端点',
      ) as Element,
    );

    expect(onSetModel).not.toHaveBeenCalled();
    await userEvent.click(document.querySelector('[data-capability-model-save]') as Element);

    expect(onSetModel).toHaveBeenCalledWith(
      'image-understanding',
      'topos.image-understanding',
      'p2',
    );
  });

  it('保存失败时保留弹窗与草稿，允许用户直接重试', async () => {
    const onSetModel = vi.fn(async () => false);
    render(
      <CapabilityPane capabilities={imageRow(null)} models={MODELS} onSetModel={onSetModel} />,
    );

    await userEvent.click(
      document.querySelector('[data-capability-model-config="image-understanding"]') as Element,
    );
    await userEvent.click(
      document.querySelector('[data-capability-model-select] [role="combobox"]') as Element,
    );
    await userEvent.click(
      [...document.querySelectorAll('.ant-select-item-option')].find(
        (one) => one.textContent === '乙端点',
      ) as Element,
    );
    await userEvent.click(document.querySelector('[data-capability-model-save]') as Element);

    expect(onSetModel).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-capability-model-dialog]')).not.toBeNull();
    expect(document.querySelector('[data-capability-model-select]')?.textContent).toContain(
      '乙端点',
    );
  });

  it('保存进行中锁住所有关闭入口，完成后才关闭', async () => {
    let finish: ((saved: boolean) => void) | undefined;
    const onSetModel = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const user = userEvent.setup();
    render(
      <CapabilityPane capabilities={imageRow(null)} models={MODELS} onSetModel={onSetModel} />,
    );

    await user.click(
      document.querySelector('[data-capability-model-config="image-understanding"]') as Element,
    );
    await user.click(
      document.querySelector('[data-capability-model-select] [role="combobox"]') as Element,
    );
    await user.click(
      [...document.querySelectorAll('.ant-select-item-option')].find(
        (one) => one.textContent === '乙端点',
      ) as Element,
    );
    await user.click(document.querySelector('[data-capability-model-save]') as Element);

    expect(
      (document.querySelector('[data-capability-model-cancel]') as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(document.querySelector('.ant-modal-close')).toBeNull();
    await user.keyboard('{Escape}');
    expect(document.querySelector('[data-capability-model-dialog]')).not.toBeNull();

    finish?.(true);
    await waitFor(() =>
      expect(document.querySelector('[data-capability-model-dialog]')).toBeNull(),
    );
  });

  it('没有有效变更时保存不可用', async () => {
    render(<CapabilityPane capabilities={imageRow(null)} models={[]} onSetModel={() => true} />);

    await userEvent.click(
      document.querySelector('[data-capability-model-config="image-understanding"]') as Element,
    );

    expect(
      (document.querySelector('[data-capability-model-save]') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('取消模型配置不提交草稿', async () => {
    const onSetModel = vi.fn(() => true);
    render(
      <CapabilityPane capabilities={imageRow(null)} models={MODELS} onSetModel={onSetModel} />,
    );

    await userEvent.click(
      document.querySelector('[data-capability-model-config="image-understanding"]') as Element,
    );
    await userEvent.click(
      document.querySelector('[data-capability-model-select] [role="combobox"]') as Element,
    );
    await userEvent.click(
      [...document.querySelectorAll('.ant-select-item-option')].find(
        (one) => one.textContent === '甲端点',
      ) as Element,
    );
    await userEvent.click(document.querySelector('[data-capability-model-cancel]') as Element);

    expect(onSetModel).not.toHaveBeenCalled();
    expect(document.querySelector('[data-capability-model-dialog]')).toBeNull();
  });

  it('下拉只列出满足该槽位用途与模态的模型', async () => {
    render(
      <CapabilityPane capabilities={imageRow(null)} models={MODELS} onSetModel={() => true} />,
    );

    await userEvent.click(
      document.querySelector('[data-capability-model-config="image-understanding"]') as Element,
    );
    await userEvent.click(
      document.querySelector('[data-capability-model-select] [role="combobox"]') as Element,
    );

    expect(document.querySelectorAll('.ant-select-item-option')).toHaveLength(2);
  });

  /** 不给回调时仍可查看当前指派，但不能保存。 */
  it('宿主没给写动作时允许查看，选择器停用且不提供保存', async () => {
    render(<CapabilityPane capabilities={imageRow('p1')} models={MODELS} />);

    await userEvent.click(
      document.querySelector('[data-capability-model-config="image-understanding"]') as Element,
    );
    expect(
      document.querySelector('[data-capability-model-select] input')?.hasAttribute('disabled'),
    ).toBe(true);
    expect(document.querySelector('[data-capability-model-save]')).toBeNull();
  });

  /** 没有模型槽的块整栏不出现——那一栏对它们没有任何意义。 */
  it('不要模型的块不摆这一栏', () => {
    render(
      <CapabilityPane
        capabilities={capabilityRowsOf([
          {
            id: 'work',
            packageName: '@topos/plugin-work',
            enabled: true,
            selfEnabled: true,
            requires: [],
          },
        ])}
      />,
    );

    expect(document.querySelector('[data-capability-models]')).toBeNull();
  });
});
