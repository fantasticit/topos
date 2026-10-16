import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginModelSection } from '@/features/capabilities/ui/PluginModelSection.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';

afterEach(cleanup);

const REQUIREMENTS = {
  anyOf: [{ purpose: 'chat', inputModalities: ['image'], outputModalities: ['text'] }],
} as const;

const SLOT = {
  key: 'fixture.primary',
  label: '主模型槽',
  requirements: REQUIREMENTS,
  profileId: null,
};
const SECOND = {
  key: 'fixture.second',
  label: '备用模型槽',
  requirements: REQUIREMENTS,
  profileId: 'p1',
};

function modelOf(
  id: string,
  name: string,
  purpose: 'chat' | 'embedding',
  image: boolean,
): ListedModel {
  return {
    id,
    channelId: 'c',
    channelDisplayName: '渠道',
    displayName: name,
    remoteModelId: id,
    purpose,
    inputModalities: image ? ['text', 'image'] : ['text'],
    outputModalities: ['text'],
    defaults: { purpose },
    references: [],
  } as unknown as ListedModel;
}

const MODELS = [
  modelOf('p1', '甲端点', 'chat', true),
  modelOf('p2', '乙端点', 'chat', true),
  modelOf('p3', '向量端点', 'embedding', false),
];

async function pick(name: string, index = 0) {
  const boxes = document.querySelectorAll('[data-capability-model-select] [role="combobox"]');
  await userEvent.click(boxes[index] as Element);
  await userEvent.click(
    [...document.querySelectorAll('.ant-select-item-option')].find(
      (one) => one.textContent === name,
    ) as Element,
  );
}

describe('配置二级页的「模型」一节', () => {
  it('同一插件的多个模型槽集中在这一节，没有弹窗', () => {
    render(
      <PluginModelSection
        pluginId="fixture.p"
        slots={[SLOT, SECOND]}
        models={MODELS}
        onSetModel={() => true}
      />,
    );

    expect(document.querySelectorAll('[data-plugin-config-model-section]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-capability-model-slot]')).toHaveLength(2);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('下拉只列出满足该槽位用途与模态的模型', async () => {
    render(
      <PluginModelSection
        pluginId="fixture.p"
        slots={[SLOT]}
        models={MODELS}
        onSetModel={() => true}
      />,
    );

    await userEvent.click(
      document.querySelector('[data-capability-model-select] [role="combobox"]') as Element,
    );

    expect(document.querySelectorAll('.ant-select-item-option')).toHaveLength(2);
  });

  it('迁移后的不兼容指派显示模型别名，但不重新进入可选列表', async () => {
    render(
      <PluginModelSection
        pluginId="fixture.p"
        slots={[{ ...SLOT, profileId: 'p3' }]}
        models={MODELS}
        onSetModel={() => true}
      />,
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

  it('选择后点保存才报出「哪个插件、哪一格、指到哪」；失败保留草稿可直接重试', async () => {
    const onSetModel = vi.fn(async () => false);
    render(
      <PluginModelSection
        pluginId="fixture.p"
        slots={[SLOT]}
        models={MODELS}
        onSetModel={onSetModel}
      />,
    );

    await pick('乙端点');
    expect(onSetModel).not.toHaveBeenCalled();
    await userEvent.click(document.querySelector('[data-plugin-config-model-save]') as Element);

    expect(onSetModel).toHaveBeenCalledTimes(1);
    expect(onSetModel).toHaveBeenCalledWith('fixture.p', 'fixture.primary', 'p2');
    expect(document.querySelector('[data-capability-model-select]')?.textContent).toContain(
      '乙端点',
    );
    expect(
      (document.querySelector('[data-plugin-config-model-save]') as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('保存进行中保存按钮锁住，防止重复提交', async () => {
    let finish: ((saved: boolean) => void) | undefined;
    const onSetModel = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <PluginModelSection
        pluginId="fixture.p"
        slots={[SLOT]}
        models={MODELS}
        onSetModel={onSetModel}
      />,
    );

    await pick('甲端点');
    const save = document.querySelector('[data-plugin-config-model-save]') as HTMLButtonElement;
    await userEvent.click(save);
    await userEvent.click(save);

    expect(onSetModel).toHaveBeenCalledOnce();
    finish?.(true);
    await waitFor(() => expect(save.className).not.toContain('loading'));
  });

  it('没有有效变更时保存不可用', () => {
    render(
      <PluginModelSection
        pluginId="fixture.p"
        slots={[SLOT]}
        models={[]}
        onSetModel={() => true}
      />,
    );

    expect(
      (document.querySelector('[data-plugin-config-model-save]') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('宿主没给写动作时可查看：选择器停用且不提供保存', () => {
    render(<PluginModelSection pluginId="fixture.p" slots={[SECOND]} models={MODELS} />);

    expect(
      document.querySelector('[data-capability-model-select] input')?.hasAttribute('disabled'),
    ).toBe(true);
    expect(document.querySelector('[data-plugin-config-model-save]')).toBeNull();
  });
});
