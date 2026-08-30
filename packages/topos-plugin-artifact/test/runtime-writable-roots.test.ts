import { mkdir, mkdtemp, rm, stat, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  activateKernelPluginDefinition,
  applyKernelPluginRuntimeContexts,
  beginRun,
  createKernelPluginRegistry,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@topos/core';
import { ARTIFACT_BUILTIN_PLUGIN } from '@/builtin-plugin';
import { ARTIFACT_CONFIG_KEY } from '@/runtime';

describe('产物自持交付落点', () => {
  it('运行贡献建立自定义落点并交出写根，越界软链不得扩大权限', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'artifact-roots-'));
    const runtime = createProcessContext({ home });
    const registrar = createKernelPluginRegistry();
    try {
      await activateKernelPluginDefinition(registrar, ARTIFACT_BUILTIN_PLUGIN, {
        provenance: 'builtin',
      });
      const workspace = await openWorkspaceContext(runtime, { userId: 'u', workspaceId: 'w' });
      await mkdir(workspace.scope.root, { recursive: true });
      const session = openSessionContext(workspace, { sessionId: 's' });
      const run = beginRun(session, { runId: 'r' });
      const context = {
        config: {
          modelName: 'fixture',
          deploymentMode: 'workspace-write' as const,
          requiredEnforcement: 'partial' as const,
          extensions: { [ARTIFACT_CONFIG_KEY]: { outputDir: 'deliveries', draftsDir: 'working' } },
        },
        services: {
          daemonHealth: () => {
            throw new Error('此用例不访问后台健康');
          },
        },
      };
      const applied = await applyKernelPluginRuntimeContexts(
        registrar.runtimeContexts,
        run,
        context.config,
        context.services,
      );
      const root = path.join(workspace.scope.root, 'deliveries');
      expect(applied.extraWritableRoots).toContain(root);
      expect((await stat(root)).isDirectory()).toBe(true);
      await symlink(home, path.join(workspace.scope.root, 'outside'));
      await expect(
        applyKernelPluginRuntimeContexts(
          registrar.runtimeContexts,
          run,
          { ...context.config, extensions: { [ARTIFACT_CONFIG_KEY]: { outputDir: 'outside' } } },
          context.services,
        ),
      ).rejects.toThrow();
      run.dispose();
      session.dispose();
      workspace.dispose();
    } finally {
      registrar.dispose();
      runtime.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
