import { PLUGIN_CONNECTION_RPC_METHODS } from '@topos/plugin-contract';
import { cleanup, fireEvent, render, waitFor, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PluginConnection } from '@/features/capabilities/ui/PluginConnection.js';
vi.mock('@/platform/desktop/open-link.js', () => ({ openExternalLink: vi.fn(async () => true) }));
afterEach(cleanup);
it.each(['connected', 'disconnected', 'unavailable'] as const)(
  '按公开状态渲染 %s，不用启用状态推断',
  async (state) => {
    const call = vi.fn(async () => ({
      state,
      ...(state === 'connected' ? { account: { name: '甲' } } : { reason: '检查配置后重试' }),
    }));
    const view = render(
      <PluginConnection
        pluginId="fixture"
        title="示例插件"
        connection={{ kind: 'endpoint' }}
        bridge={{ call }}
      />,
    );
    await waitFor(() =>
      expect(
        view.container
          .querySelector('[data-connection-state]')
          ?.getAttribute('data-connection-state'),
      ).toBe(state),
    );
  },
);
it('未声明连接方式时不显示连接区或调用状态', () => {
  const call = vi.fn();
  const view = render(
    <PluginConnection
      pluginId="fixture"
      title="示例插件"
      connection={{ kind: 'none' }}
      bridge={{ call }}
    />,
  );
  expect(view.container.children).toHaveLength(0);
  expect(call).not.toHaveBeenCalled();
});
it('表单凭据只提交声明字段，成功显示连接，断开走真实端口', async () => {
  let state = 'needs-config';
  const call = vi.fn(async (method: string) => {
    if (method === PLUGIN_CONNECTION_RPC_METHODS.connect) {
      state = 'connected';
      return { status: { state, account: { name: '甲' } } };
    }
    if (method === PLUGIN_CONNECTION_RPC_METHODS.disconnect) {
      state = 'disconnected';
    }
    return { state };
  });
  const view = render(
    <PluginConnection
      pluginId="fixture"
      title="示例插件"
      connection={{
        kind: 'apiKey',
        fields: [{ key: 'token', label: '访问令牌', secret: true, required: true }],
      }}
      bridge={{ call }}
    />,
  );
  const primary = () =>
    view.container.querySelector<HTMLButtonElement>('[data-connection-primary]')!;
  await waitFor(() => expect(primary().disabled).toBe(false));
  fireEvent.click(primary());
  const dialog = await screen.findByRole('dialog');
  const field = screen.getByLabelText('访问令牌');
  expect(field.getAttribute('type')).toBe('password');
  fireEvent.change(field, { target: { value: 'private' } });
  fireEvent.submit(dialog.querySelector('form')!);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(PLUGIN_CONNECTION_RPC_METHODS.connect, {
      pluginId: 'fixture',
      fields: { token: 'private' },
    }),
  );
  await waitFor(() =>
    expect(
      view.container
        .querySelector('[data-connection-state]')
        ?.getAttribute('data-connection-state'),
    ).toBe('connected'),
  );
  await waitFor(() => expect(primary().disabled).toBe(false));
  fireEvent.click(primary());
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(PLUGIN_CONNECTION_RPC_METHODS.disconnect, {
      pluginId: 'fixture',
    }),
  );
  await waitFor(() =>
    expect(
      view.container
        .querySelector('[data-connection-state]')
        ?.getAttribute('data-connection-state'),
    ).toBe('disconnected'),
  );
});
it('浏览器授权由平台打开，取消只撤销当前尝试，不调用账号断开', async () => {
  const call = vi.fn(async (method: string) => {
    if (method === PLUGIN_CONNECTION_RPC_METHODS.connect) {
      return {
        status: { state: 'disconnected' },
        authorizationUrl: 'https://localhost/authorize',
        attemptId: 'attempt',
      };
    }
    return { state: 'disconnected' };
  });
  const view = render(
    <PluginConnection
      pluginId="fixture"
      title="示例插件"
      connection={{ kind: 'oauth' }}
      bridge={{ call }}
    />,
  );
  const primary = () =>
    view.container.querySelector<HTMLButtonElement>('[data-connection-primary]')!;
  await waitFor(() => expect(primary().disabled).toBe(false));
  fireEvent.click(primary());
  fireEvent.submit((await screen.findByRole('dialog')).querySelector('form')!);
  const cancel = await screen.findByRole('button', { name: '取消授权' });
  await waitFor(() => expect(cancel).toHaveProperty('disabled', false));
  fireEvent.click(cancel);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(PLUGIN_CONNECTION_RPC_METHODS.cancel, {
      pluginId: 'fixture',
      attemptId: 'attempt',
    }),
  );
  expect(
    call.mock.calls.some(([method]) => method === PLUGIN_CONNECTION_RPC_METHODS.disconnect),
  ).toBe(false);
});

it('必填凭据为空或仅空白时不发送连接请求', async () => {
  const call = vi.fn(async (_method: string) => ({ state: 'needs-config' }));
  const view = render(
    <PluginConnection
      pluginId="fixture"
      title="示例插件"
      connection={{ kind: 'apiKey', fields: [{ key: 'token', label: '访问令牌', required: true }] }}
      bridge={{ call }}
    />,
  );
  const primary = view.container.querySelector<HTMLButtonElement>('[data-connection-primary]')!;
  await waitFor(() => expect(primary.disabled).toBe(false));
  fireEvent.click(primary);
  const form = (await screen.findByRole('dialog')).querySelector('form')!;
  fireEvent.submit(form);
  expect(call.mock.calls.some(([method]) => method === PLUGIN_CONNECTION_RPC_METHODS.connect)).toBe(
    false,
  );
  fireEvent.change(screen.getByLabelText('访问令牌'), { target: { value: '   ' } });
  fireEvent.submit(form);
  expect(call.mock.calls.some(([method]) => method === PLUGIN_CONNECTION_RPC_METHODS.connect)).toBe(
    false,
  );
});
