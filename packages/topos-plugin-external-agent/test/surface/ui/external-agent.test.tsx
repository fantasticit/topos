import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { ExternalAgentCenter } from '@/surface/ui/ExternalAgentCenter.js';
import { createExternalAgentPort } from '@/surface/data/port.js';
import { bridgeClient, type HostBridge } from '@test/surface/support/bridge-client.js';

afterEach(cleanup);

const CONTROL_OWNER = '@fixture/external-agent';
const CONTROL_METHODS = [
  'external-agent.list',
  'external-agent.upsert',
  'external-agent.remove',
  'external-agent.check',
] as const;

function ownerCall(catalog: unknown) {
  return vi.fn(async (method: string, params?: unknown) => {
    if (method === 'plugin.list') {
      return [{ id: CONTROL_OWNER, controls: [...CONTROL_METHODS] }];
    }
    if (method === 'plugin.call') {
      const request = params as { readonly method: string };
      return request.method === 'external-agent.list' ? catalog : { state: 'ready' };
    }
    throw new Error(`非预期调用：${method}`);
  });
}

const profile = {
  id: 'codex',
  name: 'Codex',
  provider: 'codex' as const,
  command: 'codex',
  enabled: true,
};
function fixture() {
  const call = ownerCall({ profiles: [profile] });
  return { call, port: createExternalAgentPort(bridgeClient({ call } as unknown as HostBridge))! };
}
it('配置页检查并保存程序路径和可选模型，未收集模型密钥', async () => {
  const { port, call } = fixture();
  render(<ExternalAgentCenter port={port} />);
  const command = await screen.findByLabelText('Codex 程序路径');
  fireEvent.change(command, { target: { value: 'D:/Tools/codex.exe' } });
  fireEvent.change(screen.getByLabelText('Codex 模型'), { target: { value: 'local-model' } });
  await userEvent.click(screen.getByRole('button', { name: '保存 Codex 配置' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: CONTROL_OWNER,
      method: 'external-agent.upsert',
      params: {
        profile: {
          ...profile,
          command: 'D:/Tools/codex.exe',
          model: 'local-model',
        },
      },
    }),
  );
  await userEvent.click(screen.getByRole('button', { name: '检查 Codex 状态' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: CONTROL_OWNER,
      method: 'external-agent.check',
      params: { id: 'codex' },
    }),
  );
});

it('档案尚未返回时显示卡片骨架且不误报空态', () => {
  const port = {
    list: () => new Promise<never>(() => undefined),
  } as unknown as Parameters<typeof ExternalAgentCenter>[0]['port'];
  render(<ExternalAgentCenter port={port} />);
  expect(document.querySelector('[data-agent-runtime-loading="true"]')).not.toBeNull();
  expect(screen.queryByText(/暂无 Agent 运行时档案/u)).toBeNull();
});

it('使用入口预取的档案，不在组件挂载后重复读取', async () => {
  const list = vi.fn(async () => ({ profiles: [], checks: [] }));
  const port = { list } as unknown as Parameters<typeof ExternalAgentCenter>[0]['port'];
  render(
    <ExternalAgentCenter
      port={port}
      initialCatalog={Promise.resolve({ profiles: [profile], checks: [] })}
    />,
  );
  expect(await screen.findByLabelText('Codex 程序路径')).toBeTruthy();
  expect(list).not.toHaveBeenCalled();
});

it('已有配置可添加Gemini档案并选择，模型沿用CLI配置', async () => {
  const { port, call } = fixture();
  const view = render(<ExternalAgentCenter port={port} />);
  await userEvent.click(await screen.findByRole('button', { name: '恢复 Gemini CLI 档案' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: CONTROL_OWNER,
      method: 'external-agent.upsert',
      params: {
        profile: {
          id: 'gemini',
          provider: 'gemini',
          name: 'Gemini CLI',
          command: 'gemini',
          enabled: true,
        },
      },
    }),
  );
  expect(screen.getByLabelText('Gemini CLI 模型')).toHaveProperty('value', '');
  view.unmount();
});

it('只有配置改动后才能保存，请求期间锁定字段并防止重复提交', async () => {
  let resolveSave!: () => void;
  const { port, call } = fixture();
  render(<ExternalAgentCenter port={port} />);
  const save = await screen.findByRole('button', { name: '保存 Codex 配置' });
  expect(save).toHaveProperty('disabled', true);
  const input = screen.getByLabelText('Codex 程序路径');
  fireEvent.change(input, { target: { value: 'custom-codex' } });
  call.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveSave = () => resolve({ state: 'ready' });
      }),
  );
  await userEvent.click(save);
  expect(input).toHaveProperty('disabled', true);
  resolveSave();
  await waitFor(() => expect(input).toHaveProperty('disabled', false));
  expect(save).toHaveProperty('disabled', true);
});

it('更多菜单的移除必须确认，取消不删除配置', async () => {
  const { port, call } = fixture();
  render(<ExternalAgentCenter port={port} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Codex 更多操作' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: /移除配置/ }));
  await userEvent.click(await screen.findByRole('button', { name: /取\s*消/ }));
  expect(call).not.toHaveBeenCalledWith(
    'plugin.call',
    expect.objectContaining({ method: 'external-agent.remove' }),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Codex 更多操作' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: /移除配置/ }));
  await userEvent.click(await screen.findByRole('button', { name: /移\s*除/ }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: CONTROL_OWNER,
      method: 'external-agent.remove',
      params: { id: 'codex' },
    }),
  );
  await waitFor(() => expect(screen.queryByLabelText('Codex 程序路径')).toBeNull());
});

it('键盘可展开说明与状态详情，Escape关闭并保留焦点', async () => {
  const { port } = fixture();
  render(<ExternalAgentCenter port={port} />);
  for (const name of ['Agent 运行时使用说明', 'Codex 状态详情']) {
    const button = await screen.findByRole('button', { name });
    button.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(button.getAttribute('aria-expanded')).toBe('true'));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(button.getAttribute('aria-expanded')).toBe('false'));
    expect(document.activeElement).toBe(button);
  }
});

it('已有配置可添加Antigravity档案并选择，模型沿用CLI配置', async () => {
  const { port, call } = fixture();
  const view = render(<ExternalAgentCenter port={port} />);
  await userEvent.click(await screen.findByRole('button', { name: '恢复 Antigravity CLI 档案' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('plugin.call', {
      pluginId: CONTROL_OWNER,
      method: 'external-agent.upsert',
      params: {
        profile: {
          id: 'antigravity',
          provider: 'antigravity',
          name: 'Antigravity CLI',
          command: 'agy',
          enabled: true,
        },
      },
    }),
  );
  expect(screen.getByLabelText('Antigravity CLI 模型')).toHaveProperty('value', '');
  view.unmount();
});
