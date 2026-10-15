/**
 * **Wire**：CLI 组合根下的插件间 control 调用（G3 / U10，硬切 C3a 接上 G3 记的口子）。
 *
 * 两条路都穿真实 CLI 组合函数与真实资料库插件：
 *  1. 外部 Agent 的真实清单（以可选依赖声明资料库）+ CLI 签发的端口 → 外部 Agent 自己的
 *     入库端口 → 资料库插件的 `library.*-file` 一组方法；
 *  2. CLI 数据作用域（`openCliPluginRunScope`）给生命周期钩子签发的端口，未声明依赖即拒绝。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createProcessContext, openSessionContext, openWorkspaceContext } from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import { artifactFrameOf } from '@topos/plugin-artifact';
import { createExternalFileLibrary } from '@topos/plugin-external-agent';
import type { PluginPeerAccess } from '@topos/plugin-node-api';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

import {
  closeCliPluginDataScopes,
  openCliPluginRunScope,
} from '@cli/commands/plugin-data-scopes.js';
import { cliPeerAccess } from '@cli/commands/plugin-peer-control.js';

import { externalWithArtifactContributions } from '../fixtures/artifact-host.js';

const homes: string[] = [];
afterEach(async () => Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true }))));

async function processWithWorkspace() {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-cli-peer-'));
  homes.push(home);
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, {
    userId: 'u1',
    workspaceId: 'w1',
    createIfMissing: true,
  });
  return { runtime, workspace };
}

function identityOf(registry: PluginContributionRegistry, id: string) {
  const found = registry.activePlugins().find((plugin) => plugin.id === id);
  if (found === undefined) {
    throw new Error(`夹具缺少插件 ${id}`);
  }
  return found;
}

describe('CLI 下外部 Agent 经插件间调用入库', () => {
  it('外部 Agent 的真实清单授权、CLI 目标侧执行体、真实资料库三者对上', async () => {
    const { runtime, workspace } = await processWithWorkspace();
    const registry = await externalWithArtifactContributions();
    const files = createExternalFileLibrary(
      cliPeerAccess(
        { registry, runtime, userId: 'u1', workspaceId: 'w1' },
        identityOf(registry, '@topos/plugin-external-agent'),
      ),
    );
    try {
      const first = await files.publish({
        workspaceId: 'w1',
        sessionId: 's1',
        runId: 'turn-1',
        name: 'notes/a.md',
        sourcePath: '/project/notes/a.md',
        content: Buffer.from('第一版'),
      });
      const second = await files.publish({
        workspaceId: 'w1',
        sessionId: 's1',
        runId: 'turn-2',
        name: 'notes/a.md',
        sourcePath: '/project/notes/a.md',
        content: Buffer.from('第二版'),
      });
      const fetched = await files.fetchReference({
        workspaceId: 'w1',
        id: second.id,
        maxBytes: 1024,
      });

      expect(first.frames.map((frame) => artifactFrameOf(frame)?.kind)).toEqual(['published']);
      expect(second.frames.map((frame) => artifactFrameOf(frame))).toContainEqual({
        kind: 'superseded',
        id: first.id,
        by: second.id,
      });
      expect(Buffer.from(fetched.content).toString()).toBe('第二版');
    } finally {
      workspace.dispose();
      runtime.dispose();
    }
  });
});

describe('CLI 数据作用域给生命周期签发插件间调用端口', () => {
  async function registryWithCaller(dependsOnArtifact: boolean) {
    const registry = await externalWithArtifactContributions();
    const caller = { id: '@fixture/cli-peer-caller', version: '1.0.0', generation: 1 };
    const seen: (PluginPeerAccess | undefined)[] = [];
    registry.beginActivation(
      caller,
      parseToposPluginManifest(
        JSON.stringify({
          name: caller.id,
          version: '1.0.0',
          toposPlugin: {
            protocol: '1.0',
            runtime: { entry: 'dist/plugin.js' },
            capability: {
              key: 'cli-peer-caller',
              title: '调用方',
              description: '调用方',
              defaultEnabled: true,
              dependencies: dependsOnArtifact
                ? [{ id: '@topos/plugin-artifact', range: '^0.0.1', required: false }]
                : [],
              requires: [],
              modelSlots: [],
            },
            declares: {
              tools: [],
              prompts: [],
              controls: [],
              surfaces: [],
              appActions: [],
              events: [],
              interceptors: [],
              backgroundServices: [],
              providedSlots: [],
              consumedSlots: [],
              lifecycles: [{ id: 'main' }],
            },
          },
        }),
      ),
    );
    registry.register(caller, 'lifecycle', 'main', {
      openUser(context: { readonly peers?: PluginPeerAccess }) {
        seen.push(context.peers);
        return { close() {} };
      },
    });
    await registry.completeActivation(caller);
    return { registry, seen };
  }

  it.each([
    [true, undefined],
    [false, 'PLUGIN_PEER_UNDECLARED'],
  ] as const)('声明依赖=%s 时调用结果为 %s', async (declared, expectedCode) => {
    const { runtime, workspace } = await processWithWorkspace();
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const { registry, seen } = await registryWithCaller(declared);
    try {
      const run = await openCliPluginRunScope(session, 'r1', registry);
      const peers = seen[0];
      expect(peers).toBeDefined();
      const outcome = await peers!
        .call('@topos/plugin-artifact', 'library.fetch-reference', {
          workspaceId: 'w1',
          id: 'missing',
          maxBytes: 8,
        })
        .then(
          () => 'resolved',
          (error: { readonly code?: string }) => error.code,
        );
      // 声明了依赖：调到真实资料库，它如实说「不可用」；没声明：平台在进入资料库之前就拒绝。
      expect(outcome).toBe(expectedCode ?? 'LIBRARY_REFERENCE_UNAVAILABLE');
      await run?.close();
    } finally {
      await closeCliPluginDataScopes(runtime);
      session.dispose();
      workspace.dispose();
      runtime.dispose();
    }
  });
});
