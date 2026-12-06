import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ModelAddDialog } from '@/features/models/ui/model-add-dialog.js';
import { ProviderSelectionGrid } from '@/features/models/ui/ProviderSelectionGrid.js';
import { ProviderChoices } from '@/features/models/ui/ProviderChoices.js';

afterEach(cleanup);

function renderConnection() {
  const run = vi.fn(async (method: string): Promise<unknown> =>
    method === 'model.channel.probe' ? { status: 'connected' } : [],
  );
  render(
    <ModelAddDialog
      channels={[]}
      models={[]}
      currentModelId={null}
      purposeOptions={[]}
      run={run}
      onClose={vi.fn()}
      onReadFailed={vi.fn()}
      onReadSucceeded={vi.fn()}
    />,
  );
  return run;
}

function choice(id: string) {
  return document.querySelector<HTMLButtonElement>(`[data-model-provider="${id}"]`)!;
}

it('更换供应商清空密钥，自定义连接使用自己的名称、地址和认证提交', async () => {
  const run = renderConnection();
  const user = userEvent.setup();
  await user.click(choice('openai'));
  const key = () => document.querySelector<HTMLInputElement>('[data-model-api-key]')!;
  await user.type(key(), 'previous-secret');
  await user.click(screen.getByRole('button', { name: '更换' }));
  await user.click(choice('ollama'));
  expect(key()).toBeNull();
  await user.click(screen.getByRole('button', { name: '更换' }));
  await user.click(choice('custom'));
  expect(key().value).toBe('');
  await user.type(document.querySelector('[data-model-channel-name]')!, '私有网关');
  await user.type(
    document.querySelector('[data-model-channel-base-url]')!,
    'http://127.0.0.1:9000/v1',
  );
  await user.type(key(), 'gateway-secret');
  await user.click(document.querySelector('[data-model-connect]')!);
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith(
      'model.catalog.probe',
      expect.objectContaining({
        providerId: 'custom',
        baseUrl: 'http://127.0.0.1:9000/v1',
        auth: 'bearer',
        apiKey: 'gateway-secret',
      }),
    ),
  );
  expect(run.mock.calls.some(([method]) => method === 'model.channel.upsert')).toBe(false);
});

it('方向键移动到相邻供应商并触发相应选择', () => {
  const onApi = vi.fn();
  render(<ProviderChoices providers={[]} onProvider={vi.fn()} onApi={onApi} />);
  choice('openai').focus();
  fireEvent.keyDown(choice('openai'), { key: 'ArrowRight' });
  expect(document.activeElement).toBe(choice('deepseek'));
  expect(onApi).toHaveBeenCalledWith('deepseek');
});

it('上下方向键跨分组保持列位置，首尾键可到达兼容服务', () => {
  const onSelect = vi.fn();
  render(
    <ProviderSelectionGrid
      choices={[
        { id: 'local', name: '本机服务', subtitle: '', local: true },
        { id: 'cloud-a', name: '云端甲', subtitle: '', local: false },
        { id: 'cloud-b', name: '云端乙', subtitle: '', local: false },
        { id: 'custom', name: '兼容服务', subtitle: '', local: false },
      ]}
      onSelect={onSelect}
    />,
  );
  const positions = [
    ['local', 0, 0],
    ['cloud-a', 0, 100],
    ['cloud-b', 200, 100],
    ['custom', 0, 200],
  ] as const;
  for (const [id, left, top] of positions) {
    vi.spyOn(choice(id), 'getBoundingClientRect').mockReturnValue({ left, top } as DOMRect);
  }
  fireEvent.keyDown(choice('local'), { key: 'ArrowDown' });
  expect(document.activeElement).toBe(choice('cloud-a'));
  fireEvent.keyDown(choice('cloud-a'), { key: 'ArrowDown' });
  expect(document.activeElement).toBe(choice('custom'));
  fireEvent.keyDown(choice('custom'), { key: 'ArrowUp' });
  expect(document.activeElement).toBe(choice('cloud-a'));
  fireEvent.keyDown(choice('cloud-a'), { key: 'End' });
  expect(onSelect).toHaveBeenLastCalledWith('custom');
});
