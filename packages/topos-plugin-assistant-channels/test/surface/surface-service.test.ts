import { expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { assistantChannelSurfacePort } from '@/surface/surface-service.js';
it('摘要界面端口只经插件公开控制面传递策略版本与目标', async () => {
  const callControl = vi.fn().mockResolvedValue({ policies: [], available: true });
  const port = assistantChannelSurfacePort({ callControl } as unknown as PluginSurfaceClient);
  await expect(port.summaries?.load()).resolves.toEqual({ policies: [], available: true });
  const draft = {
    id: 'p',
    expectedRevision: 3,
    workspaceId: 'w',
    bindingId: 'b',
    enabled: true,
    events: ['completed'] as 'completed'[],
  };
  await port.summaries?.save(draft);
  expect(callControl).toHaveBeenLastCalledWith('connector.summary.save', draft);
  await port.summaries?.remove('p', 4);
  expect(callControl).toHaveBeenLastCalledWith('connector.summary.remove', {
    id: 'p',
    expectedRevision: 4,
  });
});
