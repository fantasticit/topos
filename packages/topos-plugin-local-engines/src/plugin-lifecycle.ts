import type {
  PluginDataScopeHandle,
  PluginLifecycleContribution,
  PluginScopeContext,
} from '@topos/plugin-node-api';
import {
  PLUGIN_USER_RUNTIME_CAPABILITY,
  type PluginUserRuntime,
  type PluginUserRuntimeAccess,
} from '@topos/plugin-node-api';

import {
  createExternalHostFacade,
  createExternalOwnedRuntime,
  type ExternalHostFacade,
} from './node/host-runtime.js';
import { externalUserRuntimeOptions } from './node/user-runtime-options.js';
import { withSessionPresentation } from './node/session-presentation.js';
import {
  createExternalSessionInputs,
  withSessionInputs,
  type ExternalSessionInputs,
} from './node/session-input/index.js';
import { createExternalFileLibrary } from './file-library.js';

export type ExternalOwnedRuntime = ReturnType<typeof createExternalOwnedRuntime>;
export type { ExternalHostFacade } from './node/host-runtime.js';

interface UserRecord {
  readonly id: string;
  closed: boolean;
  runtime?: ExternalOwnedRuntime | undefined;
  controlRuntime?: ExternalHostFacade | undefined;
  /** 平台签发了会话控制端口时才有：本插件经它认领会话输入（U19）。 */
  sessionInputs?: ExternalSessionInputs | undefined;
}

interface WorkspaceRecord {
  readonly id: string;
  readonly user: UserRecord;
}

interface LifecycleDependencies {
  readonly createOwnedRuntime?: typeof createExternalOwnedRuntime;
  readonly createHostFacade?: typeof createExternalHostFacade;
}

export interface ExternalPluginLifecycle {
  readonly contribution: PluginLifecycleContribution;
  controlRuntimeFor(scope: PluginDataScopeHandle): ExternalHostFacade | undefined;
  /** 当前唯一打开的用户作用域的会话输入；认领上下文不带用户，宿主同一时刻只开一个。 */
  currentSessionInputs(): ExternalSessionInputs | undefined;
  /** 当前唯一打开的用户作用域的运行时门面（列模型复用常驻进程用；同一时刻只开一个）。 */
  currentControlRuntime(): ExternalHostFacade | undefined;
  sessionInputsFor(userId: string): ExternalSessionInputs | undefined;
}

function closeOnce(task: () => void | Promise<void>): () => Promise<void> {
  let closing: Promise<void> | undefined;
  return () => (closing ??= Promise.resolve().then(task));
}

interface LifecycleRecords {
  readonly users: WeakMap<PluginDataScopeHandle, UserRecord>;
  /** 仍打开着的用户作用域（会话输入按用户查找）。 */
  readonly open: Set<UserRecord>;
  readonly workspaces: WeakMap<PluginDataScopeHandle, WorkspaceRecord>;
}

/**
 * 组合根交来通用的用户资源时，在用户作用域里起本插件的长生命周期运行时：入库经插件间调用
 * （资料库插件缺席时明确降级），会话呈现与会话输入经平台按本插件这一代签发的端口自建。
 */
function openHostRuntime(
  user: UserRecord,
  access: PluginUserRuntime,
  context: PluginScopeContext<'user'>,
  createOwnedRuntime: typeof createExternalOwnedRuntime,
  createHostFacade: typeof createExternalHostFacade,
): void {
  const files = createExternalFileLibrary(context.peers);
  const host = externalUserRuntimeOptions(access, context.presentation);
  // 会话输入与运行时互相引用：门面建好之前不会有任务通知或认领到达。
  const late: { facade?: ExternalHostFacade } = {};
  const sessionInputs =
    context.sessionControl === undefined
      ? undefined
      : createExternalSessionInputs({
          onSessionSourceChanged: access.invalidateCatalog,
          userId: user.id,
          docs: host.context.docs,
          control: context.sessionControl,
          presenter: context.presentation,
          files,
          runtime: () => {
            if (late.facade === undefined) {
              throw new Error('外部 Agent 运行时尚未就绪。');
            }
            return late.facade;
          },
        });
  const runtime = createOwnedRuntime(
    withSessionPresentation(withSessionInputs(host, sessionInputs), context.presentation, files),
  );
  const controlRuntime = createHostFacade(runtime, files);
  late.facade = controlRuntime;
  user.runtime = runtime;
  user.controlRuntime = controlRuntime;
  user.sessionInputs = sessionInputs;
  // 运行时恢复完之后先为本插件占着的会话各报一份队列快照：宿主重启后的「正在恢复」占位据此原位替换。
  void runtime.ready
    .then(() => (user.closed ? undefined : sessionInputs?.publishHeldQueues()))
    .catch(() => undefined);
}

function lifecycleContribution(
  records: LifecycleRecords,
  createOwnedRuntime: typeof createExternalOwnedRuntime,
  createHostFacade: typeof createExternalHostFacade,
): PluginLifecycleContribution {
  const { users, workspaces } = records;
  return Object.freeze({
    openUser(context: PluginScopeContext<'user'>) {
      const user: UserRecord = { id: context.scope.assertActive().id, closed: false };
      const access = context.platform.capability<PluginUserRuntimeAccess>(
        PLUGIN_USER_RUNTIME_CAPABILITY,
      );
      if (access !== undefined) {
        openHostRuntime(user, access.open(), context, createOwnedRuntime, createHostFacade);
      }
      users.set(context.scope, user);
      records.open.add(user);
      const close = closeOnce(async () => {
        user.closed = true;
        records.open.delete(user);
        users.delete(context.scope);
        await user.runtime?.close();
      });
      return {
        quiesce: () => user.runtime?.quiesce(),
        close,
      };
    },
    openWorkspace(context: PluginScopeContext<'workspace'>) {
      const user = context.parent === undefined ? undefined : users.get(context.parent);
      if (user === undefined) {
        return { close() {} };
      }
      const record = { id: context.scope.assertActive().id, user };
      workspaces.set(context.scope, record);
      return {
        async close() {
          workspaces.delete(context.scope);
          await user.runtime?.closeWorkspace(record.id);
        },
      };
    },
    openSession(context: PluginScopeContext<'session'>) {
      const workspace = context.parent === undefined ? undefined : workspaces.get(context.parent);
      if (workspace === undefined) {
        return { close() {} };
      }
      const sessionId = context.scope.assertActive().id;
      return {
        async close() {
          await workspace.user.runtime?.closeSession(workspace.id, sessionId);
        },
      };
    },
  });
}

/** 一代插件内的用户作用域运行时。 */
export function createExternalPluginLifecycle(
  dependencies: LifecycleDependencies = {},
): ExternalPluginLifecycle {
  const createOwnedRuntime = dependencies.createOwnedRuntime ?? createExternalOwnedRuntime;
  const createHostFacade = dependencies.createHostFacade ?? createExternalHostFacade;
  const records: LifecycleRecords = {
    users: new WeakMap(),
    open: new Set(),
    workspaces: new WeakMap(),
  };
  const current = () => [...records.open].find((user) => !user.closed);
  return Object.freeze({
    contribution: lifecycleContribution(records, createOwnedRuntime, createHostFacade),
    controlRuntimeFor(scope: PluginDataScopeHandle) {
      const user = records.users.get(scope);
      return user === undefined || user.closed ? undefined : user.controlRuntime;
    },
    currentSessionInputs: () => current()?.sessionInputs,
    currentControlRuntime: () => current()?.controlRuntime,
    sessionInputsFor: (userId: string) =>
      [...records.open].find((user) => !user.closed && user.id === userId)?.sessionInputs,
  });
}
