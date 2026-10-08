import type {
  PluginDataScopeHandle,
  PluginDataScopeIdentity,
  PluginIdentity,
  PluginProcessAccess,
  PluginProcessAccessProvider,
} from '@topos/plugin-node-api';
import { createPluginProcessAccessProvider } from '@topos/plugin-node-api';
import { createScopeEpoch, type PluginContributionRegistry } from '@topos/plugin-runtime';

let invocationSequence = 0;

const defaultDenyProvider = createPluginProcessAccessProvider();

export interface CliPluginProcessInvocation {
  readonly access: PluginProcessAccess;
  readonly scope: PluginDataScopeHandle;
  close(): Promise<void>;
}

export interface CliPluginProcessInvocationLifecycle {
  readonly registry?: PluginContributionRegistry | undefined;
  readonly closeScope?: ((scope: PluginDataScopeIdentity) => Promise<void>) | undefined;
}

function samePlugin(left: PluginIdentity, right: PluginIdentity): boolean {
  return (
    left.id === right.id && left.version === right.version && left.generation === right.generation
  );
}

/** CLI 命令调用只活在本次 invocation；缺省 provider 不解析路径、不创建 backend。 */
export function openCliPluginProcessInvocation(
  plugin: PluginIdentity,
  commandId: string,
  provider: PluginProcessAccessProvider = defaultDenyProvider,
  lifecycle: CliPluginProcessInvocationLifecycle = {},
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
    const identity = scope.assertActive();
    let closeOperation: Promise<void> | undefined;
    let stopDrain = (): void => undefined;
    const close = (): Promise<void> => {
      closeOperation ??= (async () => {
        stopDrain();
        epoch.expire();
        await lifecycle.closeScope?.(identity);
      })();
      return closeOperation;
    };
    stopDrain =
      lifecycle.registry?.onDrain(async (draining) => {
        if (samePlugin(draining, plugin)) {
          await close();
        }
      }) ?? stopDrain;
    return Object.freeze({ access, scope, close });
  } catch (error) {
    epoch.expire();
    throw error;
  }
}
