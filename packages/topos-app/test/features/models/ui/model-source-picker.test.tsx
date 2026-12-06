/**
 * 首次引导模型一步（U26）：未选服务商时前进按钮禁用；选定后打开同一个添加向导并预先选中它。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ModelSourcePicker } from '@/features/models/ui/ModelSourcePicker.js';

afterEach(cleanup);

function renderPicker() {
  const run = vi.fn(async (method: string): Promise<unknown> =>
    method === 'model.catalog.local-providers'
      ? [{ id: 'ready-one', name: 'C', description: 'c', installed: true, signedIn: true }]
      : [],
  );
  render(
    <ModelSourcePicker
      run={run}
      channels={[]}
      models={[]}
      currentModelId={null}
      purposeOptions={[]}
    />,
  );
  return run;
}

const next = () => document.querySelector<HTMLButtonElement>('[data-model-source-next]')!;

it('未选服务商时前进按钮禁用，选定后打开添加向导并预选该服务商', async () => {
  const user = userEvent.setup();
  renderPicker();
  expect(next().disabled).toBe(true);
  expect(document.querySelector('[data-model-add-dialog]')).toBeNull();
  await user.click(document.querySelector('[data-model-provider="deepseek"]')!);
  expect(next().disabled).toBe(false);
  await user.click(next());
  expect(document.querySelector('[data-model-add-dialog]')).not.toBeNull();
  /* 预选的是 API 服务：向导直接要密钥。 */
  expect(document.querySelector('[data-model-api-key]')).not.toBeNull();
});

it('本机程序排在网格前面并带就绪标记；「从本机应用导入」打开导入扫描', async () => {
  const user = userEvent.setup();
  const run = renderPicker();
  await waitFor(() => expect(document.querySelector('[data-provider-ready]')).not.toBeNull());
  expect(document.querySelector('[data-model-provider]')?.getAttribute('data-model-provider')).toBe(
    'ready-one',
  );
  await user.click(document.querySelector('[data-model-import-local]')!);
  await waitFor(() => expect(run).toHaveBeenCalledWith('model.local-import.scan', {}));
});
