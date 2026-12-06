import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AuxiliaryModelsPage } from '@/features/models/ui/AuxiliaryModelsPage.js';
import { ModelSettingsProvider } from '@/features/models/application/model-settings-context.js';
import { ScopedRequestProvider } from '@/shared/ui/ScopedRequest.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';

afterEach(cleanup);
const model: ListedModel = {
  id: 'profile',
  channelId: 'connection',
  channelDisplayName: '连接',
  displayName: '模型',
  remoteModelId: 'model',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  references: [],
};
const purpose = {
  key: 'extra-purpose',
  ownerId: '@fixture/provider',
  title: '附加用途',
  canConfigure: true,
  availability: 'unbound',
  selection: null,
  requirements: { anyOf: [{ purpose: 'chat' }] },
};
function setup(models: ListedModel[] = [], locked = false) {
  let enabled = true;
  let connected = true;
  const bindings = new Map<string, string>();
  const owners = () => [
    {
      id: purpose.ownerId,
      enablement: { enabled, selfEnabled: enabled, ...(locked ? { pinned: '固定启用' } : {}) },
    },
  ];
  const run = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === 'auxiliary.route.get') {
      return { revision: 2, value: { enabled: false, profileIds: ['profile'] } };
    }
    if (method === 'auxiliary.route.set') {
      return { revision: 3, value: params.value };
    }
    if (method === 'model.auxiliary.list') {
      return {
        purposes: [purpose, { ...purpose, key: 'second-purpose', title: '第二用途' }].map(
          (item) => ({
            ...item,
            availability: bindings.has(item.key) ? 'bound' : 'unbound',
            selection: bindings.has(item.key)
              ? { kind: 'profile', profileId: bindings.get(item.key) }
              : null,
          }),
        ),
      };
    }
    if (method === 'plugin.list') {
      return owners();
    }
    if (method === 'plugin.set-enabled') {
      enabled = params.enabled === true;
      return owners();
    }
    if (method === 'model.auxiliary.set') {
      bindings.set(String(params.key), String(params.profileId));
      return {};
    }
    if (method === 'model.catalog.list') {
      if (!connected) {
        throw new Error('服务不可达');
      }
      return { entries: [{ id: model.remoteModelId }] };
    }
    if (method === 'model.favorites.list') {
      return { revision: 0, items: [] };
    }
    return {};
  });
  const call = vi.fn(async () => ({ status: 'completed' }));
  const navigate = vi.fn();
  const view = render(
    <ModelSettingsProvider
      value={{
        run,
        models,
        channels: [
          {
            id: 'connection',
            displayName: '连接',
            protocol: 'openai-compatible',
            baseUrl: 'http://127.0.0.1:39471/v1',
            auth: 'none',
            apiKeySet: false,
          },
        ],
        currentModelId: null,
      }}
    >
      <ScopedRequestProvider
        value={{ session: { ref: { workspaceId: 'w', sessionId: 's' } }, call, active: () => true }}
      >
        <AuxiliaryModelsPage
          visible
          section={undefined}
          tab="auxiliary"
          navigate={navigate}
          setDirty={vi.fn()}
        />
      </ScopedRequestProvider>
    </ModelSettingsProvider>,
  );
  return {
    view,
    run,
    call,
    navigate,
    disconnect: () => {
      connected = false;
    },
  };
}
it('未配置模型时保留页首引导与只读用途', async () => {
  const { view, navigate } = setup();
  fireEvent.click(view.getByRole('button', { name: '添加模型供应商' }));
  expect(navigate).toHaveBeenCalledWith('model');
  await waitFor(() =>
    expect(view.container.querySelector('[data-settings-section="extra-purpose"]')).not.toBeNull(),
  );
  const sections = [...view.container.querySelectorAll('[data-settings-section]')];
  expect(
    sections.some((section) => section.getAttribute('data-settings-section') === 'favorites'),
  ).toBe(false);
});
it('无可用模型时用途开关和连接检查均不能发起写入或调用', async () => {
  const { view, run, call } = setup();
  const card = view.container.querySelector<HTMLElement>(
    '[data-settings-section="title-generation"]',
  )!;
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('auxiliary.route.get', { purpose: 'title-generation' }),
  );
  const enabled = within(card).getByRole('switch');
  expect(enabled.hasAttribute('disabled')).toBe(true);
  const check = within(card).getByRole('button');
  expect(check.hasAttribute('disabled')).toBe(true);
  fireEvent.click(enabled);
  fireEvent.click(check);
  expect(run.mock.calls.some(([method]) => method === 'auxiliary.route.set')).toBe(false);
  expect(call).not.toHaveBeenCalled();
});
it('用途开关提交原修订，连接检查保留任务归属并在行内显示结果', async () => {
  const { view, run, call } = setup([model]);
  const card = view.container.querySelector<HTMLElement>(
    '[data-settings-section="title-generation"]',
  )!;
  const enabled = within(card).getByRole('switch');
  await waitFor(() => expect(enabled.hasAttribute('disabled')).toBe(false));
  fireEvent.click(enabled);
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('auxiliary.route.set', {
      purpose: 'title-generation',
      expectedRevision: 2,
      value: { enabled: true, profileIds: ['profile'] },
    }),
  );
  expect(call).not.toHaveBeenCalled();
  const check = within(card).getByRole('button', { name: '检查连接' });
  fireEvent.click(check);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      'auxiliary.generate',
      expect.objectContaining({
        workspaceId: 'w',
        sessionId: 's',
        purpose: 'title-generation',
        healthCheck: true,
        requestId: expect.any(String),
      }),
    ),
  );
  await waitFor(() => expect(check.parentElement?.querySelector('[role="status"]')).not.toBeNull());
});
it('贡献用途通过公开绑定和目录接口配置与检查，不发起任务生成', async () => {
  const { view, run, call } = setup([model]);
  await waitFor(() =>
    expect(view.container.querySelector('[data-settings-section="extra-purpose"]')).not.toBeNull(),
  );
  const card = view.container.querySelector<HTMLElement>(
    '[data-settings-section="extra-purpose"]',
  )!;
  expect(within(card).getByRole('switch').getAttribute('aria-checked')).toBe('true');
  expect(within(card).getByRole('button', { name: '检查连接' }).hasAttribute('disabled')).toBe(
    true,
  );
  fireEvent.mouseDown(within(card).getByRole('combobox'));
  fireEvent.click(
    await view.findByText('模型 · 连接', { selector: '.ant-select-item-option-content' }),
  );
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('model.auxiliary.set', {
      pluginId: '@fixture/provider',
      key: 'extra-purpose',
      profileId: 'profile',
    }),
  );
  expect(call).not.toHaveBeenCalled();
});

it('所属功能启停在同一功能的用途间同步并保持宿主锁定', async () => {
  const { view, run } = setup([model]);
  const card = (key: string) =>
    view.container.querySelector<HTMLElement>(`[data-settings-section="${key}"]`)!;
  await waitFor(() => expect(card('extra-purpose')).not.toBeNull());
  fireEvent.click(within(card('extra-purpose')).getByRole('switch'));
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('plugin.set-enabled', {
      pluginId: purpose.ownerId,
      enabled: false,
    }),
  );
  await waitFor(() =>
    expect(within(card('second-purpose')).getByRole('switch').getAttribute('aria-checked')).toBe(
      'false',
    ),
  );
  fireEvent.click(within(card('second-purpose')).getByRole('switch'));
  await waitFor(() =>
    expect(within(card('extra-purpose')).getByRole('switch').getAttribute('aria-checked')).toBe(
      'true',
    ),
  );
  cleanup();
  const fixed = setup([model], true);
  await waitFor(() =>
    expect(
      fixed.view.container.querySelector('[data-settings-section="extra-purpose"]'),
    ).not.toBeNull(),
  );
  const control = within(
    fixed.view.container.querySelector<HTMLElement>('[data-settings-section="extra-purpose"]')!,
  ).getByRole('switch');
  fireEvent.click(control);
  expect(control.hasAttribute('disabled')).toBe(true);
  expect(fixed.run.mock.calls.some(([method]) => method === 'plugin.set-enabled')).toBe(false);
});

it('绑定完成后使用所属模型来源检查连接，连接失败可恢复且不触发生成', async () => {
  const { view, run, call, disconnect } = setup([model]);
  const card = () =>
    view.container.querySelector<HTMLElement>('[data-settings-section="extra-purpose"]')!;
  await waitFor(() => expect(card()).not.toBeNull());
  fireEvent.mouseDown(within(card()).getByRole('combobox'));
  fireEvent.click(
    await view.findByText('模型 · 连接', { selector: '.ant-select-item-option-content' }),
  );
  await waitFor(() =>
    expect(within(card()).getByRole('button', { name: '检查连接' }).hasAttribute('disabled')).toBe(
      false,
    ),
  );
  fireEvent.click(within(card()).getByRole('button', { name: '检查连接' }));
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('model.catalog.list', { channelId: model.channelId }),
  );
  await waitFor(() =>
    expect(within(card()).getByRole('button', { name: '检查连接' }).hasAttribute('disabled')).toBe(
      false,
    ),
  );
  disconnect();
  fireEvent.click(within(card()).getByRole('button', { name: '检查连接' }));
  await waitFor(() => expect(within(card()).getByRole('alert')).not.toBeNull());
  expect(within(card()).getByRole('button', { name: '检查连接' }).hasAttribute('disabled')).toBe(
    false,
  );
  expect(call).not.toHaveBeenCalled();
});
