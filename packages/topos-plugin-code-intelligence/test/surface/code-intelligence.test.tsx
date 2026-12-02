// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CodeIntelligence } from '@/surface/code-intelligence.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
it('开关使用探测回执的真实修订，不覆盖其他窗口设置', async () => {
  const callControl = vi.fn(async () => ({
    available: true,
    document: { revision: 5, value: { enabled: false } },
  }));
  render(
    <CodeIntelligence
      client={{ callControl } as unknown as PluginSurfaceClient}
      workspaceId="workspace"
      workspaceName="研发"
    />,
  );
  const toggle = screen.getByRole('switch');
  await waitFor(() => expect(toggle).toHaveProperty('disabled', false));
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('code-intelligence.configure', {
      workspaceId: 'workspace',
      enabled: true,
      expectedRevision: 5,
    }),
  );
});
