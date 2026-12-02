import type { PluginControlContext } from '@topos/plugin-node-api';
import { expect, it } from 'vitest';

import { githubControl } from '@/control.js';

it('没有会话时仍可打开当前工作区的仓库，拒绝访问其他工作区', async () => {
  const context = {
    workspaceId: 'workspace',
  } as unknown as PluginControlContext;
  const load = (workspaceId: string) =>
    githubControl.handle(context, 'github.repository', { workspaceId });
  await expect(load('workspace')).resolves.toEqual({ root: null, repos: [] });
  await expect(load('other')).rejects.toThrow();
});
