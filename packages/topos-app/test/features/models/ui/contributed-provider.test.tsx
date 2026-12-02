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
      channels={[]}
      initialKind="sample"
      run={run}
      onClose={() => undefined}
      onSaved={saved}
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

it('供应商选择接入同一密钥表单，并把实际输入交给来源保存接口', async () => {
  const saved = vi.fn();
  const run = vi.fn(async () => ({ id: 'api-source' }));
  render(
    <ProviderAddDialog providers={[]} channels={[]} run={run} onClose={vi.fn()} onSaved={saved} />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'OpenAI' }));
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '供应商名称' })),
  );
  const address = screen.getByRole('textbox', { name: '服务地址' }) as HTMLInputElement;
  await user.clear(address);
  await user.type(address, 'http://127.0.0.1:9010/v1');
  await user.type(screen.getByLabelText('API 密钥'), 'private-test-key');
  await user.click(screen.getByRole('button', { name: '保存供应商' }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith('api-source'));
  expect(run).toHaveBeenCalledWith(
    'model.channel.upsert',
    expect.objectContaining({
      providerId: 'openai',
      baseUrl: 'http://127.0.0.1:9010/v1',
      auth: 'bearer',
      apiKey: 'private-test-key',
    }),
  );
  expect(run).toHaveBeenCalledTimes(1);
});

it('返回选择后切换兼容服务，重新填写地址与凭据，不继承上一供应商密钥', async () => {
  const run = vi.fn(async () => ({ id: 'custom-source' }));
  render(
    <ProviderAddDialog
      providers={[]}
      channels={[]}
      run={run}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'OpenAI' }));
  await user.type(screen.getByLabelText('API 密钥'), 'previous-secret');
  await user.click(screen.getByRole('button', { name: '更换' }));
  await user.click(document.querySelector('[data-model-provider="custom"]')!);
  expect((screen.getByLabelText('API 密钥') as HTMLInputElement).value).toBe('');
  await user.type(screen.getByLabelText('供应商名称'), '私有网关');
  await user.type(screen.getByLabelText('服务地址'), 'http://127.0.0.1:9001/v1');
  await user.click(screen.getByLabelText('认证方式'));
  await user.click(screen.getByTitle('无需认证'));
  await user.click(screen.getByRole('button', { name: '保存供应商' }));
  expect(run).toHaveBeenCalledWith('model.channel.upsert', {
    displayName: '私有网关',
    providerId: 'custom',
    protocol: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:9001/v1',
    auth: 'none',
  });
});
