import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ModelPickStep } from '@/features/models/ui/model-pick-step.js';
import { catalogListingOf } from '@/features/models/model/model-catalog.js';
import { CORE_MODEL_PURPOSE_OPTIONS } from '@/features/models/model/model-purpose-options.js';

afterEach(cleanup);

function setup() {
  const onSave = vi.fn();
  render(
    <ModelPickStep
      channelId="c1"
      sourceLabel="本地服务"
      listing={catalogListingOf({
        entries: [
          { id: 'old', configuredCount: 1, kind: 'unknown', sources: {} },
          {
            id: 'alpha',
            configuredCount: 0,
            kind: 'chat',
            purpose: 'chat',
            hasConsumer: true,
            sources: {},
          },
          {
            id: 'beta',
            configuredCount: 0,
            kind: 'chat',
            purpose: 'chat',
            hasConsumer: true,
            sources: {},
          },
        ],
      })}
      loading={false}
      error={undefined}
      currentModelName="已有模型"
      requiresDefault={false}
      existingAliases={['old']}
      existingModelIds={[]}
      purposeOptions={CORE_MODEL_PURPOSE_OPTIONS}
      saveError=""
      saving={false}
      canGoBack={false}
      onBack={vi.fn()}
      onCancel={vi.fn()}
      onRetry={vi.fn()}
      onResolve={vi.fn()}
      onSave={onSave}
    />,
  );
  return onSave;
}

function checkbox(selector: string): HTMLInputElement {
  return document.querySelector<HTMLInputElement>(`input${selector}, ${selector} input`)!;
}

it('全选混合目录时跳过已有未知模型，只提交新增模型', () => {
  const onSave = setup();
  const all = checkbox('[data-model-select-all]');
  expect(all).not.toBeNull();
  fireEvent.click(all);
  expect(checkbox('[data-catalog-model="old"]').checked).toBe(true);
  const save = document.querySelector<HTMLButtonElement>('[data-model-batch-save]')!;
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  expect(onSave).toHaveBeenCalledWith(
    [
      expect.objectContaining({ remoteModelId: 'alpha' }),
      expect.objectContaining({ remoteModelId: 'beta' }),
    ],
    undefined,
  );
});

it('搜索范围内全选与取消保留隐藏选择，并反映半选状态', () => {
  setup();
  const all = checkbox('[data-model-select-all]');
  fireEvent.click(checkbox('[data-catalog-model="beta"]'));
  expect(all.indeterminate).toBe(true);
  const search = document.querySelector('[data-model-pick-search]')!;
  fireEvent.change(search, { target: { value: 'alpha' } });
  expect(all.checked).toBe(false);
  fireEvent.click(all);
  expect(checkbox('[data-catalog-model="alpha"]').checked).toBe(true);
  fireEvent.click(all);
  fireEvent.change(search, { target: { value: '' } });
  expect(checkbox('[data-catalog-model="alpha"]').checked).toBe(false);
  expect(checkbox('[data-catalog-model="beta"]').checked).toBe(true);
  expect(all.indeterminate).toBe(true);
  fireEvent.change(search, { target: { value: 'missing' } });
  expect(all.disabled).toBe(true);
  expect(all.checked).toBe(false);
});

it('分类全选只勾选当前分类，全部取消后不能保存', () => {
  const onSave = setup();
  fireEvent.click(document.querySelector('[data-model-category="chat"]')!);
  const all = checkbox('[data-model-select-all]');
  fireEvent.click(all);
  expect(all.checked).toBe(true);
  fireEvent.click(document.querySelector('[data-model-category="__all"]')!);
  expect(checkbox('[data-catalog-model="old"]').checked).toBe(false);
  expect(all.indeterminate).toBe(true);
  fireEvent.click(all);
  fireEvent.click(all);
  const save = document.querySelector<HTMLButtonElement>('[data-model-batch-save]')!;
  expect(save.disabled).toBe(true);
  fireEvent.click(save);
  expect(onSave).not.toHaveBeenCalled();
});

it('仅勾选已有模型不会保存，也不会产生重复配置', () => {
  const onSave = setup();
  fireEvent.click(checkbox('[data-catalog-model="old"]'));
  const save = document.querySelector<HTMLButtonElement>('[data-model-batch-save]')!;
  expect(save.disabled).toBe(true);
  fireEvent.click(save);
  expect(onSave).not.toHaveBeenCalled();
});
