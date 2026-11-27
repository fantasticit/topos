import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ModelsSettingsPage } from '@/features/models/ui/ModelsSettingsPage.js';
import { ModelSettingsProvider } from '@/features/models/application/model-settings-context.js';

afterEach(cleanup);
describe('模型来源身份', () => {
  it('真实连接身份不与托管说明入口混用，编辑仍指向原连接', async () => {
    const run = vi.fn(modelResponse);
    render(
      <ModelSettingsProvider
        value={{
          run,
          models: [],
          currentModelId: null,
          channels: [
            {
              id: 'managed',
              displayName: '自有连接',
              protocol: 'openai-compatible',
              baseUrl: 'http://127.0.0.1:9',
              auth: 'none',
              apiKeySet: false,
            },
          ],
        }}
      >
        <ModelsSettingsPage
          tab="model"
          section={undefined}
          visible
          navigate={() => undefined}
          setDirty={() => undefined}
        />
      </ModelSettingsProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: '来源操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '编辑来源' }));
    expect((screen.getByLabelText('来源名称') as HTMLInputElement).value).toBe('自有连接');
    await waitFor(() => expect(run).toHaveBeenCalled());
    expect(run.mock.calls.some(([method]) => method === 'model.managed.status')).toBe(false);
  });
  it('更多菜单经真实入口读取本地配置，不提交导入或修改来源', async () => {
    const run = vi.fn(modelResponse);
    render(
      <ModelSettingsProvider value={{ run, models: [], channels: [], currentModelId: null }}>
        <ModelsSettingsPage
          tab="model"
          section={undefined}
          visible
          navigate={() => undefined}
          setDirty={() => undefined}
        />
      </ModelSettingsProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '更多' }));
    await user.click(await screen.findByRole('menuitem', { name: '从本机应用导入' }));
    await waitFor(() => expect(run).toHaveBeenCalledWith('model.local-import.scan', {}));
    expect(
      run.mock.calls.some(
        ([method]) => method === 'model.exchange.commit' || method === 'model.channel.upsert',
      ),
    ).toBe(false);
  });
});

function modelResponse(method: string): Promise<unknown> {
  if (method === 'model.presentation.get') {
    return Promise.resolve({
      revision: 0,
      grouping: 'provider',
      sourceOrder: [],
      hiddenProfileIds: [],
      groups: [],
    });
  }
  if (method === 'auxiliary.route.get') {
    return Promise.resolve({ revision: 0, value: { enabled: false, profileIds: [] } });
  }
  return Promise.resolve(method === 'model.auxiliary.list' ? { purposes: [] } : []);
}
