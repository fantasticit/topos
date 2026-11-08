import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import type { ConnectorPort } from '@/surface/model/connector-port.js';
import { ConnectorSetup } from '@/surface/ui/ConnectorSetup.js';

afterEach(cleanup);

it('凭据授权后可从配置表单直接保存空的成员与群名单', async () => {
  const configure = vi.fn(async () => undefined);
  const port: ConnectorPort = {
    load: vi.fn(),
    begin: vi.fn(async () => ({
      id: 'auth',
      provider: 'fixture',
      status: 'confirmed' as const,
      expiresAt: Date.now() + 10_000,
    })),
    poll: vi.fn(),
    cancel: vi.fn(async () => undefined),
    configure,
    update: vi.fn(),
    remove: vi.fn(),
    testSend: vi.fn(),
    retry: vi.fn(),
  };
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  render(
    <ConnectorSetup
      definition={{
        id: 'fixture',
        name: '测试通道',
        auth: 'credentials',
        description: '',
        capabilities: { receiveTasks: true, reply: true, sendProactive: 'supported', groups: true },
      }}
      port={port}
      workspaces={[{ id: 'workspace', name: '工作区' }]}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );

  await user.click(screen.getByRole('button', { name: '验证并继续' }));
  await user.click(await screen.findByRole('button', { name: '保存连接' }));
  await waitFor(() =>
    expect(configure).toHaveBeenCalledWith(
      'auth',
      expect.objectContaining({ allowedSenders: [], allowedGroups: [] }),
      undefined,
    ),
  );
});
