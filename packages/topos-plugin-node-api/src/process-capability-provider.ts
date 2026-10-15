import path from 'node:path';

import type {
  DuplexProcess,
  PluginProcessAccessProvider,
  PluginProcessLaunch,
  PluginProcessWorkspaceCwdReference,
} from './process-supervisor.js';
import type { PluginDataScopeHandle, PluginDataScopeIdentity } from './data-scope.js';
import type { PluginIdentity } from './index.js';

export interface PluginProcessCapabilityLaunchRequest {
  readonly plugin: PluginIdentity;
  readonly scope: PluginDataScopeHandle;
  readonly launch: PluginProcessLaunch;
  readonly resolveWorkspaceCwd?: (() => Promise<string>) | undefined;
}

export interface PluginProcessAccessProviderOptions {
  readonly launcher?:
    ((request: PluginProcessCapabilityLaunchRequest) => Promise<DuplexProcess>) | undefined;
  /** 返回组合根已经解析并约束过的绝对工作区根；插件永远看不到该回调。 */
  readonly workspaceRootOf?:
    ((scope: PluginDataScopeIdentity) => string | Promise<string>) | undefined;
}

interface WorkspaceBinding {
  readonly scope: PluginDataScopeHandle;
  readonly identity: PluginDataScopeIdentity;
}

function samePlugin(left: PluginIdentity, right: PluginIdentity): boolean {
  return (
    left.id === right.id && left.version === right.version && left.generation === right.generation
  );
}

function sameScope(left: PluginDataScopeIdentity, right: PluginDataScopeIdentity): boolean {
  return (
    samePlugin(left.plugin, right.plugin) &&
    left.kind === right.kind &&
    left.id === right.id &&
    left.epoch === right.epoch
  );
}

function workspaceReference(): PluginProcessWorkspaceCwdReference {
  return Object.freeze({ kind: 'workspace' }) as PluginProcessWorkspaceCwdReference;
}

/**
 * 组合根共享的 owner/scope→process access 工厂。
 *
 * 缺省不装 launcher，因而零 ceiling/零 grant 时在任何路径解析前拒绝。workspace cwd
 * 只以 WeakMap 中的对象身份绑定当前 run scope，并把实际路径解析延迟到授权实现调用。
 */
export function createPluginProcessAccessProvider(
  options: PluginProcessAccessProviderOptions = {},
): PluginProcessAccessProvider {
  const workspaces = new WeakMap<PluginProcessWorkspaceCwdReference, WorkspaceBinding>();
  return Object.freeze({
    access(plugin: PluginIdentity, scope: PluginDataScopeHandle) {
      const identity = scope.assertActive();
      if (!samePlugin(plugin, identity.plugin)) {
        throw new Error('process capability owner 与 scope identity 不匹配。');
      }
      const workspaceCwd =
        identity.kind === 'run' && options.workspaceRootOf !== undefined
          ? workspaceReference()
          : undefined;
      if (workspaceCwd !== undefined) {
        workspaces.set(workspaceCwd, { scope, identity });
      }
      return Object.freeze({
        ...(workspaceCwd === undefined ? {} : { workspaceCwd }),
        async launch(launch: PluginProcessLaunch): Promise<DuplexProcess> {
          const active = scope.assertActive();
          if (!samePlugin(plugin, active.plugin) || !sameScope(identity, active)) {
            throw new Error('process capability invocation scope 已失效。');
          }
          const binding =
            launch.cwdReference === undefined ? undefined : workspaces.get(launch.cwdReference);
          if (
            launch.cwdKind === 'workspace' &&
            (binding === undefined ||
              binding.scope !== scope ||
              !sameScope(binding.identity, active))
          ) {
            throw new Error('process capability workspace cwd 引用缺失、伪造或已过期。');
          }
          if (launch.cwdKind !== 'workspace' && launch.cwdReference !== undefined) {
            throw new Error('process capability cwd 引用与请求类型不匹配。');
          }
          if (options.launcher === undefined) {
            throw new Error(
              'process capability 默认拒绝：组合根尚未配置 deployment ceiling 与 executable grant。',
            );
          }
          const resolveWorkspaceCwd =
            binding === undefined
              ? undefined
              : async () => {
                  const before = scope.assertActive();
                  if (!sameScope(binding.identity, before) || before.kind !== 'run') {
                    throw new Error('process capability workspace cwd scope 已失效。');
                  }
                  const root = await options.workspaceRootOf!(before);
                  const after = scope.assertActive();
                  if (!sameScope(before, after) || !path.isAbsolute(root)) {
                    throw new Error('process capability workspace cwd 解析结果无效。');
                  }
                  return root;
                };
          return options.launcher({ plugin, scope, launch, resolveWorkspaceCwd });
        },
      });
    },
  });
}
