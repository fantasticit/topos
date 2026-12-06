/**
 * 一次运行装配里**不依赖模型**的那几段：工具执行环境与插件运行附件。
 *
 * 平台主运行（`run-driver.ts`）与会话工具访问（`plugin-session-tools.ts`）调的是同一份——
 * 两处各写一遍，壳、环境表、长驻进程表与插件附件的装法迟早漂移，而漂移没有任何一处会报错。
 */
import { settleCleanup, type AgentConfig, type SandboxMode } from '@topos/core';
import {
  activatePluginRunContributions,
  createPluginExtensionSlotAccess,
  createPluginPeerAccess,
  type ActivePluginRunContributions,
  type PluginContributionGenerationSnapshot,
} from '@topos/plugin-runtime';

import type { execConfigOf } from './host-command-config.js';
import type { ToposHost } from './host.js';
import { invokePeerControl } from './plugin-call-rpc.js';
import { openHostPluginRunScope } from './plugin-data-scopes.js';
import { HOST_REQUIRED_ENFORCEMENT } from './types.js';

/** 工具执行环境：沙箱档、壳、环境表、长驻进程表与强制级别。 */
export function toolEnvironmentOf(
  host: ToposHost,
  sessionId: string,
  sandboxMode: SandboxMode,
  exec: ReturnType<typeof execConfigOf>,
): Pick<
  AgentConfig,
  | 'deploymentMode'
  | 'shell'
  | 'shellDialect'
  | 'bashTool'
  | 'env'
  | 'background'
  | 'requiredEnforcement'
> {
  return {
    deploymentMode: sandboxMode,
    shell: exec.shell,
    shellDialect: exec.shellDialect,
    bashTool: exec.bashTool,
    env: exec.env,
    /*
     * **长驻进程按会话取，不按运行造**。这一行就是「起个开发服务器」能活过本轮的全部落地：
     * 这里写成 `createBackgroundProcesses()` 的话，每轮一份新的空表，模型下一轮既读不到输出
     * 也杀不掉它，而进程还在机器上跑着。
     */
    background: host.background.of(sessionId),
    requiredEnforcement: HOST_REQUIRED_ENFORCEMENT,
  };
}

export async function activateScopedPluginRun(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  runId: string,
  context: Parameters<typeof activatePluginRunContributions>[1],
  enabledPluginIds: ReadonlySet<string>,
  pluginGeneration: PluginContributionGenerationSnapshot,
): Promise<ActivePluginRunContributions> {
  const dataRun = await openHostPluginRunScope(
    host,
    workspaceId,
    sessionId,
    runId,
    context.run,
    enabledPluginIds,
    pluginGeneration.registry,
  );
  let attached: ActivePluginRunContributions | undefined;
  try {
    attached = await activatePluginRunContributions(
      pluginGeneration.registry,
      {
        ...context,
        extensionSlots:
          dataRun?.extensionSlots ?? createPluginExtensionSlotAccess(pluginGeneration.registry),
      },
      enabledPluginIds,
      // 与控制面、后台服务同一种签发：按运行贡献所属插件这一代，授权与在途账本都在平台一侧。
      (plugin) =>
        pluginGeneration.registry === undefined
          ? undefined
          : createPluginPeerAccess({
              registry: pluginGeneration.registry,
              caller: plugin,
              invoke: (target, method, params, signal, caller) =>
                invokePeerControl(host, target, method, params, signal, caller),
            }),
    );
    pluginGeneration.assertCurrent();
    const completed = attached;
    return {
      config: completed.config,
      ready: (agent, config) => completed.ready(agent, config),
      runToolOwnerOf: (tool) => completed.runToolOwnerOf(tool),
      async close() {
        await settleCleanup([() => attached?.close(), () => dataRun?.close()], {
          message: 'Host 插件运行层未能完整释放。',
        });
      },
    };
  } catch (error) {
    await settleCleanup([() => attached?.close(), () => dataRun?.close()], {
      primary: error,
      message: 'Host 插件运行附件装配失败，且数据作用域未能完整释放。',
    });
    throw error;
  }
}
