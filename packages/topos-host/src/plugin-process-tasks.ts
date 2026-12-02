import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import type {
  PluginDataScopeHandle,
  PluginIdentity,
  PluginProcessTaskAccess,
} from '@topos/plugin-node-api';
import { createScopeEpoch } from '@topos/plugin-runtime';
import type { ToposHost } from './host.js';
import { hostPluginProcessAccessProvider } from './host-process-policy-wire.js';
import { createPluginProcessScope } from './plugin-process-scope.js';
import { trackWorkspaceProcessTask } from './workspace-process-tasks.js';

interface RootIdentity {
  root: string;
  dev: bigint;
  ino: bigint;
}
const roots = new WeakMap<ToposHost, Map<string, RootIdentity>>();

export async function processTaskRoot(host: ToposHost, id: string): Promise<string> {
  const identity = roots.get(host)?.get(id);
  if (identity === undefined) {
    throw new Error('执行附件已失效。');
  }
  const current = await stat(identity.root, { bigint: true });
  if (
    (await realpath(identity.root)) !== identity.root ||
    current.dev !== identity.dev ||
    current.ino !== identity.ino
  ) {
    throw new Error('工作区目录已替换，请重新授权后重试。');
  }
  return identity.root;
}

/** 仅把当前用户可访问工作区绑定给确切插件代；排空与显式关闭共用一次回收。 */
export function createPluginProcessTasks(
  host: ToposHost,
  plugin: PluginIdentity,
  parent?: PluginDataScopeHandle,
): PluginProcessTaskAccess {
  return {
    open: (input) =>
      trackWorkspaceProcessTask(host, input.workspaceId, async (releaseTracking) => {
        parent?.assertActive();
        const registry = host.pluginContributions;
        if (registry?.generationState(plugin) !== 'active') {
          throw new Error('能力代已失效。');
        }
        const provider = hostPluginProcessAccessProvider(host);
        if (provider === undefined) {
          throw new Error('当前执行能力不可用，请检查运行配置。');
        }
        const workspace = await host.workspaceOf(input.workspaceId);
        const root = await realpath(workspace.scope.root);
        const id = `${host.userId}:${input.operationId}:${randomUUID()}`;
        const entries = roots.get(host) ?? new Map<string, RootIdentity>();
        roots.set(host, entries);
        const info = await stat(root, { bigint: true });
        entries.set(id, { root, dev: info.dev, ino: info.ino });
        const epoch = createScopeEpoch('run', id);
        const local = epoch.handle();
        const scope: PluginDataScopeHandle = {
          assertActive: () => {
            parent?.assertActive();
            return { ...local.assertActive(), plugin, kind: 'run' };
          },
          onInvalidate: (fn) => local.onInvalidate(fn),
        };
        let access: ReturnType<typeof provider.access>;
        try {
          access = provider.access(plugin, scope);
        } catch (error) {
          entries.delete(id);
          epoch.expire();
          throw error;
        }
        const managed = createPluginProcessScope(access);
        let closing: Promise<void> | undefined;
        let releaseParent: () => void = () => undefined;
        let releaseDrain: () => void = () => undefined;
        const close = (): Promise<void> => {
          closing ??= (async () => {
            epoch.expire();
            entries.delete(id);
            releaseParent();
            releaseDrain();
            try {
              await managed.close();
            } finally {
              releaseTracking();
            }
          })();
          return closing;
        };
        releaseParent = parent?.onInvalidate(() => void close()) ?? releaseParent;
        releaseDrain = registry.onDrain(async (owner) => {
          if (owner.id === plugin.id && owner.generation === plugin.generation) {
            await close();
          }
        });
        if (registry.generationState(plugin) !== 'active') {
          await close();
          throw new Error('能力代已失效。');
        }
        return {
          processes: {
            ...managed.access,
            ...(access.workspaceCwd === undefined ? {} : { workspaceCwd: access.workspaceCwd }),
          },
          close,
        };
      }),
  };
}
