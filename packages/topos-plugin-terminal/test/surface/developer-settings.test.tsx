// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DeveloperSettings } from '@/surface/developer-settings.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
it('偏好保存带上读取的修订而非覆盖现存配置', async () => {
  const callControl = vi.fn(async () => ({
    document: { revision: 9, value: { shellId: 'bash' } },
    shells: [{ id: 'bash', command: '/bin/bash' }],
  }));
  render(
    <DeveloperSettings
      client={{ callControl } as unknown as PluginSurfaceClient}
      workspaceId="workspace"
      workspaceName="研发"
    />,
  );
  const save = screen.getByRole('button', { name: '保存偏好' });
  await waitFor(() => expect(save).toHaveProperty('disabled', false));
  fireEvent.click(save);
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('terminal.preferences.save', {
      shellId: 'bash',
      expectedRevision: 9,
    }),
  );
});
