import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { NewEngineSession } from '@/features/external-agent/ui/NewEngineSession.js';
import { ExternalAgentCenter } from '@/features/external-agent/ui/ExternalAgentCenter.js';
import { createExternalAgentPort } from '@/features/external-agent/data/port.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

const profile = { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true };
function fixture() {
  const call = vi.fn(async (method: string) =>
    method === 'external-agent.list' ? { profiles: [profile] } : { state: 'ready' },
  );
  return { call, port: createExternalAgentPort({ call } as unknown as HostBridge)! };
}
it('选择外部引擎时提交明确的档案、目录和首条任务', async () => {
  const { port } = fixture();
  const create = vi.fn(async () => undefined);
  render(<NewEngineSession port={port} onCreate={create} onCancel={() => undefined} />);
  await waitFor(() => expect(screen.getByRole('option', { name: 'Codex' })).toBeDefined());
  fireEvent.change(screen.getByLabelText('执行引擎'), { target: { value: 'codex' } });
  fireEvent.change(screen.getByLabelText('项目目录'), { target: { value: 'D:/Projects/sample' } });
  fireEvent.change(screen.getByLabelText('任务内容'), { target: { value: '创建文件' } });
  fireEvent.click(screen.getByRole('button', { name: '创建会话' }));
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith(
      { agent: 'codex', project: 'D:/Projects/sample' },
      '创建文件',
    ),
  );
});
it('配置页检查并保存程序路径和可选模型，未收集模型密钥', async () => {
  const { port, call } = fixture();
  render(<ExternalAgentCenter port={port} />);
  const command = await screen.findByLabelText('Codex 程序路径');
  fireEvent.change(command, { target: { value: 'D:/Tools/codex.exe' } });
  fireEvent.change(screen.getByLabelText('Codex 模型'), { target: { value: 'local-model' } });
  await userEvent.click(screen.getByRole('button', { name: '保存 Codex 配置' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('external-agent.upsert', {
      profile: {
        ...profile,
        command: 'D:/Tools/codex.exe',
        model: 'local-model',
      },
    }),
  );
  await userEvent.click(screen.getByRole('button', { name: '检查 Codex 状态' }));
  await waitFor(() => expect(call).toHaveBeenCalledWith('external-agent.check', { id: 'codex' }));
});

it('已有配置可添加Gemini档案并选择，模型沿用CLI配置', async () => {
  const { port, call } = fixture();
  const view = render(<ExternalAgentCenter port={port} />);
  await userEvent.click(await screen.findByRole('button', { name: '恢复 Gemini CLI 档案' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('external-agent.upsert', {
      profile: {
        id: 'gemini',
        provider: 'gemini',
        name: 'Gemini CLI',
        command: 'gemini',
        enabled: true,
      },
    }),
  );
  expect(screen.getByLabelText('Gemini CLI 模型')).toHaveProperty('value', '');
  view.unmount();
});
