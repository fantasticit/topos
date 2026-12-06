import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ProviderAddDialog,
  type ContributedProvider,
} from '@/features/models/ui/contributed-providers.js';
import { ContributedProviderDetail } from '@/features/models/ui/ContributedProviderDetail.js';
afterEach(cleanup);
const provider: ContributedProvider = {
  kind: 'sample',
  displayName: '示例供应商',
  icon: 'box',
  local: true,
  available: true,
  defaultBaseUrl: 'http://127.0.0.1:9',
  controls: {
    detect: 'fixture.detect',
    listModels: 'fixture.list',
    pullModel: 'fixture.pull',
    status: 'fixture.status',
    cancel: 'fixture.cancel',
  },
};
it('从贡献类型自动检测并通过供应商登记接口提交，不走旧的二次模型添加', async () => {
  const saved = vi.fn();
  const run = vi.fn(async (method: string) =>
    method === 'model.provider.probe' ? { connected: true } : { id: 'registered' },
  );
  render(
    <ProviderAddDialog
      providers={[provider]}
      initialKind="sample"
      run={run}
      onClose={() => undefined}
      onSaved={saved}
      onApi={vi.fn()}
    />,
  );
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('model.provider.probe', {
      kind: 'sample',
      baseUrl: provider.defaultBaseUrl,
    }),
  );
  await userEvent.setup().click(screen.getByRole('button', { name: '添加供应商' }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith('registered'));
  expect(run).toHaveBeenCalledWith('model.provider.add', {
    kind: 'sample',
    baseUrl: provider.defaultBaseUrl,
    credentials: {},
  });
  expect(run.mock.calls.some(([method]) => method === 'model.profile.create-many')).toBe(false);
});
it('详情开关更新选择器偏好，获取动作携带供应商身份并取消同一操作', async () => {
  const run = vi.fn(async (method: string) => {
    if (method === 'model.provider.progress') {
      return null;
    }
    if (method === 'model.provider.pull') {
      return { operationId: 'job', phase: 'pulling', progress: { completed: 1, total: 2 } };
    }
    if (method === 'model.provider.stop') {
      return { operationId: 'job', phase: 'cancelled' };
    }
    return {};
  });
  const presentation = vi.fn();
  render(
    <ContributedProviderDetail
      channel={{
        id: 'source',
        displayName: '示例',
        protocol: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:9/v1',
        auth: 'none',
        apiKeySet: false,
        provider: { kind: 'sample', ownerId: '@fixture/source', baseUrl: 'http://127.0.0.1:9' },
      }}
      provider={provider}
      models={[
        {
          id: 'p',
          channelId: 'source',
          channelDisplayName: '示例',
          displayName: '模型',
          remoteModelId: 'm',
          purpose: 'chat',
          inputModalities: ['text'],
          outputModalities: ['text'],
          defaults: { purpose: 'chat' },
          references: [],
        },
      ]}
      settings={{
        revision: 0,
        sourceOrder: [],
        hiddenProfileIds: [],
        grouping: 'provider',
        groups: [],
      }}
      run={run}
      onConnection={() => undefined}
      onPresentation={presentation}
    />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('switch'));
  expect(presentation).toHaveBeenCalledWith({ hiddenProfileIds: ['p'] });
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('model.provider.refresh', { channelId: 'source' }),
  );
  await user.click(screen.getByRole('button', { name: '获取模型' }));
  await user.type(screen.getByLabelText('模型名称'), 'actual');
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '获取模型' }));
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('model.provider.pull', {
      channelId: 'source',
      model: 'actual',
    }),
  );
  await user.click(await screen.findByRole('button', { name: '取消获取' }));
  await waitFor(() =>
    expect(run).toHaveBeenCalledWith('model.provider.stop', {
      channelId: 'source',
      operationId: 'job',
    }),
  );
});

it('API 服务不在这里直接保存：选中即交回统一添加向导，不写盘', async () => {
  const run = vi.fn(async (_method: string) => ({ id: 'api-source' }));
  const onApi = vi.fn();
  render(
    <ProviderAddDialog
      providers={[]}
      run={run}
      onClose={vi.fn()}
      onSaved={vi.fn()}
      onApi={onApi}
    />,
  );
  await userEvent.setup().click(document.querySelector('[data-model-provider="openai"]')!);
  expect(onApi).toHaveBeenCalledWith('openai');
  expect(run.mock.calls.some(([method]) => method === 'model.channel.upsert')).toBe(false);
});
