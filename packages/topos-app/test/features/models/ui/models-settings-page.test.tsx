import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    expect((screen.getByLabelText('供应商名称') as HTMLInputElement).value).toBe('自有连接');
    await waitFor(() => expect(run).toHaveBeenCalled());
    expect(run.mock.calls.some(([method]) => method === 'model.managed.status')).toBe(false);
  });
  it('API 来源的连接状态取自宿主持久化的探测结论', async () => {
    const base = {
      protocol: 'openai-compatible' as const,
      baseUrl: 'http://127.0.0.1:9',
      auth: 'bearer' as const,
      apiKeySet: true,
    };
    render(
      <ModelSettingsProvider
        value={{
          run: vi.fn(modelResponse),
          models: [],
          currentModelId: null,
          channels: [
            { ...base, id: 'a', displayName: '探测通过', connection: { status: 'connected' } },
            { ...base, id: 'b', displayName: '探测失败', connection: { status: 'failed' } },
            { ...base, id: 'c', displayName: '从未探测' },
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
    const statusOf = (name: string) =>
      screen
        .getAllByRole('button')
        .find((one) => one.getAttribute('aria-pressed') !== null && one.textContent?.includes(name))
        ?.querySelector('[role="img"]')
        ?.getAttribute('aria-label');
    const statuses = ['探测通过', '探测失败', '从未探测'].map(statusOf);
    expect(statuses.every((one) => typeof one === 'string')).toBe(true);
    expect(new Set(statuses).size).toBe(3);
  });
  it('左栏入口经真实能力读取本地配置，不提交导入或修改来源', async () => {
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
    await user.click(screen.getByRole('button', { name: '管理供应商连接' }));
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

it('供应商排序和模型开关以真实修订提交，切换供应商保持模型身份', async () => {
  const channel = {
    id: 'first',
    displayName: '连接一',
    protocol: 'openai-compatible' as const,
    baseUrl: 'http://127.0.0.1:9',
    auth: 'none' as const,
    apiKeySet: false,
  };
  const model = {
    id: 'profile-one',
    channelId: channel.id,
    displayName: '模型一',
    channelDisplayName: channel.displayName,
    remoteModelId: 'remote-one',
    purpose: 'chat',
    inputModalities: ['text'] as const,
    outputModalities: ['text'] as const,
    defaults: { purpose: 'chat' },
    references: [],
  };
  const run = vi.fn(modelResponse);
  const { container } = render(
    <ModelSettingsProvider
      value={{
        run,
        models: [model],
        channels: [channel, { ...channel, id: 'second', displayName: '连接二' }],
        currentModelId: null,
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
  await waitFor(() => expect(run).toHaveBeenCalledWith('model.presentation.get', {}));
  await user.click(await screen.findByRole('switch', { name: '模型一可见性' }));
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('model.presentation.update', {
      hiddenProfileIds: ['profile-one'],
      expectedRevision: 0,
    }),
  );
  const draggable = container.querySelectorAll('[draggable="true"]');
  fireEvent.drop(draggable[1]!, { dataTransfer: { getData: () => 'first' } });
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('model.presentation.update', {
      sourceOrder: ['second', 'first'],
      expectedRevision: 0,
    }),
  );
  await user.click(screen.getByRole('button', { name: /连接二 0 个模型/ }));
  expect(container.querySelector('[data-model-profile="profile-one"]')).toBeNull();
});

it('没有来源时空态主按钮打开统一添加向导；选 API 服务不会绕过验证直接保存', async () => {
  const run = vi.fn(modelResponse);
  render(
    <ModelSettingsProvider value={{ run, models: [], currentModelId: null, channels: [] }}>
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
  await user.click(document.querySelector('[data-model-add-source]')!);
  expect(document.querySelector('[data-model-add-dialog]')).not.toBeNull();
  await user.click(document.querySelector('[data-model-provider="openai"]')!);
  await user.type(document.querySelector('[data-model-api-key]')!, 'sk-test');
  await user.click(document.querySelector('[data-model-connect]')!);
  await waitFor(() =>
    expect(run.mock.calls.some(([method]) => method === 'model.channel.probe')).toBe(true),
  );
  expect(run.mock.calls.some(([method]) => method === 'model.channel.upsert')).toBe(false);
});
