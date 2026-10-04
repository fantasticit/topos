import type { RunContext } from '@topos/core';
import type {
  PluginDataScopeHandle,
  PluginLifecycleContribution,
  PluginScopeContext,
} from '@topos/plugin-node-api';

import {
  createExternalHostFacade,
  createExternalOwnedRuntime,
  type ExternalHostFacade,
  type ExternalOwnedRuntimeOptions,
} from './node/host-runtime.js';

export const EXTERNAL_RUNTIME_PLATFORM_CAPABILITY = 'external-agent.runtime';

export interface ExternalRuntimePlatformPort {
  /** 返回组合根拥有的原始窄端口；调用本身受 user scope epoch guard。 */
  open(): ExternalOwnedRuntimeOptions;
  /** 只发布 Host 真正消费的用例端口；领域对象与关闭权不越过插件边界。 */
  publish(runtime: ExternalHostFacade): () => void;
}

interface RunContextPort {
  current(): RunContext;
}

export type ExternalOwnedRuntime = ReturnType<typeof createExternalOwnedRuntime>;
export type { ExternalHostFacade } from './node/host-runtime.js';

export interface ExternalPluginLifecycle {
  readonly contribution: PluginLifecycleContribution;
  runtimeFor(run: RunContext): ExternalOwnedRuntime | undefined;
}

/** generation 内的 user runtime 与 run lease；manager 不再由 AgentConfig 反向注入。 */
export function createExternalPluginLifecycle(): ExternalPluginLifecycle {
  const users = new WeakMap<PluginDataScopeHandle, ExternalOwnedRuntime>();
  const workspaces = new WeakMap<
    PluginDataScopeHandle,
    { readonly id: string; readonly runtime: ExternalOwnedRuntime }
  >();
  const sessions = new WeakMap<
    PluginDataScopeHandle,
    {
      readonly workspaceId: string;
      readonly sessionId: string;
      readonly runtime: ExternalOwnedRuntime;
    }
  >();
  const runs = new WeakMap<RunContext, ExternalOwnedRuntime>();
  const contribution: PluginLifecycleContribution = Object.freeze({
    openUser(context: PluginScopeContext<'user'>) {
      const port = context.platform.capability<ExternalRuntimePlatformPort>(
        EXTERNAL_RUNTIME_PLATFORM_CAPABILITY,
      );
      if (port === undefined) {
        return { close() {} };
      }
      const options = port.open();
      const runtime = createExternalOwnedRuntime(options);
      const unpublish = port.publish(createExternalHostFacade(runtime));
      users.set(context.scope, runtime);
      return {
        quiesce: () => runtime.quiesce(),
        async close() {
          unpublish();
          users.delete(context.scope);
          await runtime.close();
        },
      };
    },
    openWorkspace(context: PluginScopeContext<'workspace'>) {
      const runtime = context.parent === undefined ? undefined : users.get(context.parent);
      if (runtime === undefined) {
        return { close() {} };
      }
      const id = context.scope.assertActive().id;
      workspaces.set(context.scope, { id, runtime });
      return {
        async close() {
          workspaces.delete(context.scope);
          await runtime.closeWorkspace(id);
        },
      };
    },
    openSession(context: PluginScopeContext<'session'>) {
      const workspace = context.parent === undefined ? undefined : workspaces.get(context.parent);
      if (workspace === undefined) {
        return { close() {} };
      }
      const sessionId = context.scope.assertActive().id;
      sessions.set(context.scope, {
        workspaceId: workspace.id,
        sessionId,
        runtime: workspace.runtime,
      });
      return {
        async close() {
          sessions.delete(context.scope);
          await workspace.runtime.closeSession(workspace.id, sessionId);
        },
      };
    },
    openRun(context: PluginScopeContext<'run'>) {
      const session = context.parent === undefined ? undefined : sessions.get(context.parent);
      const run = context.platform.capability<RunContextPort>('run.context')?.current();
      const runtime = session?.runtime;
      if (runtime === undefined || run === undefined) {
        return { close() {} };
      }
      runs.set(run, runtime);
      return {
        close() {
          runs.delete(run);
        },
      };
    },
  });

  return Object.freeze({ contribution, runtimeFor: (run: RunContext) => runs.get(run) });
}
