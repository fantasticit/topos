// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SshConfiguration } from '@/surface/ssh-configuration.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
it('编辑已保存主机保留外层身份与修订，不尝试远程连接', async () => {
  const callControl = vi.fn(async (method: string) =>
    method === 'ssh-config.list'
      ? {
          hosts: [
            {
              id: 'host',
              document: {
                revision: 8,
                value: {
                  label: '构建服务器',
                  hostname: '127.0.0.1',
                  username: 'builder',
                  port: 22,
                },
              },
            },
          ],
        }
      : { revision: 9 },
  );
  render(
    <SshConfiguration
      client={{ callControl } as unknown as PluginSurfaceClient}
      workspaceId="workspace"
      workspaceName="研发"
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: '编辑主机' }));
  fireEvent.change(screen.getByRole('textbox', { name: '主机名称' }), {
    target: { value: '构建节点' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存本机配置' }));
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('ssh-config.save', {
      id: 'host',
      expectedRevision: 8,
      label: '构建节点',
      hostname: '127.0.0.1',
      username: 'builder',
      port: 22,
      publicKey: undefined,
    }),
  );
  expect(callControl.mock.calls.every(([method]) => method.startsWith('ssh-config.'))).toBe(true);
});
