import type {
  PluginDataScopeHandle,
  PluginIdentity,
  PluginProcessAccess,
  PluginProcessAccessProvider,
} from '@topos/plugin-node-api';
import { createScopeEpoch } from '@topos/plugin-runtime';

let invocationSequence = 0;

const defaultDenyProvider: PluginProcessAccessProvider = Object.freeze({
  access(_plugin: PluginIdentity, scope: PluginDataScopeHandle) {
    return Object.freeze({
      async launch() {
        scope.assertActive();
        throw new Error(
          'process capability 默认拒绝：CLI 尚未配置 deployment ceiling 与 executable grant。',
        );
      },
    });
  },
});

export interface CliPluginProcessInvocation {
  readonly access: PluginProcessAccess;
  readonly scope: PluginDataScopeHandle;
  close(): void;
}

/** CLI 命令调用只活在本次 invocation；缺省 provider 不解析路径、不创建 backend。 */
export function openCliPluginProcessInvocation(
  plugin: PluginIdentity,
  commandId: string,
  provider: PluginProcessAccessProvider = defaultDenyProvider,
): CliPluginProcessInvocation {
  invocationSequence += 1;
  const epoch = createScopeEpoch('run', `cli:${commandId}:${String(invocationSequence)}`);
  const local = epoch.handle();
  const scope: PluginDataScopeHandle = Object.freeze({
    assertActive: () => Object.freeze({ ...local.assertActive(), plugin, kind: 'run' as const }),
    onInvalidate: (listener: () => void) => local.onInvalidate(listener),
  });
  try {
    const access = provider.access(plugin, scope);
    return Object.freeze({ access, scope, close: () => void epoch.expire() });
  } catch (error) {
    epoch.expire();
    throw error;
  }
}
