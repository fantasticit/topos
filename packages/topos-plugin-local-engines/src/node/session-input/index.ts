/**
 * **本插件的会话输入认领（U19）与会话展示（U20）**：模型优先选中的引擎与固定引擎会话都在主模型
 * 之前由这里认领；认领之后经平台签发的会话控制端口汇报相位、提问、停止与队列，平台不认识外部
 * 任务或绑定。
 */
import type { DocStore } from '@topos/core';
import {
  sessionInputContribution,
  sessionProjectionContribution,
  type PluginSessionInputClaim,
  type PluginSessionInputContext,
  type PluginSessionInputContribution,
  type PluginSessionProjectionContribution,
  type PluginSessionQueueAction,
  type PluginSessionQueueContext,
  type PluginSessionQueueParams,
  type PluginSessionRef,
} from '@topos/plugin-node-api';

import {
  createSessionSourceNotifier,
  sessionExecutorOf,
  type SessionExecutor,
} from './session-source.js';

import type { ProviderEvent } from '../../ports.js';
import { externalEngineOf } from '../../engine/engines.js';
import { EXTERNAL_AGENT_PLUGIN_ID } from '../../session-events.js';
import { readExternalBinding, type ExternalSessionBinding } from '../../session-binding.js';
import type { ExternalTask } from '../../task-types.js';
import { bindingForRoutedInput, createBoundSessionInputs } from './bound-session.js';
import { createExternalSessionInputContext, type ExternalSessionInputPorts } from './context.js';
import { enginePermissionPort } from './engine-permission.js';
import { publishHeldQueues } from './held-queues.js';
import { actOnExternalQueue } from './queue.js';
import type { ExternalRuntimeBaseOptions, ExternalRuntimeHostOptions } from '../host-runtime.js';

export const EXTERNAL_SESSION_INPUT_ID = 'local-engines-session-input';
export const EXTERNAL_SESSION_PROJECTION_ID = 'local-engines-session';

export function createExternalSessionInputs(ports: ExternalSessionInputPorts) {
  const host = createExternalSessionInputContext(ports);
  const bound = createBoundSessionInputs(host);
  const sourceChanged = createSessionSourceNotifier(ports.userId, ports.onSessionSourceChanged);
  return Object.freeze({
    async claim(context: PluginSessionInputContext): Promise<PluginSessionInputClaim> {
      // 选了本插件的引擎行：没有绑定就以这一句落模型优先绑定（首句即绑定）。
      const binding = await bindingForRoutedInput(host, context.session, context.input.engine);
      return binding?.engineModel === undefined
        ? { kind: 'unclaimed' }
        : bound.claim(context, binding);
    },
    act: (
      session: PluginSessionRef,
      action: PluginSessionQueueAction,
      params: PluginSessionQueueParams,
      context: PluginSessionQueueContext,
    ) => actOnExternalQueue(host, session, action, params, context),
    /** 运行时的任务通知：先报会话执行者变化，再交给固定引擎会话。 */
    observe(task: ExternalTask, event?: ProviderEvent): void {
      sourceChanged(task);
      bound.observe(task, event);
    },
    /** 引擎会话执行方经平台申请越界权限（`engine-permission.ts`）。 */
    permissionFor: (task: ExternalTask) => enginePermissionPort(host, task),
    sessionExecutor: (session: PluginSessionRef) =>
      sessionExecutorOf(ports.docs, ports.userId, session, async () => {
        const runtime = ports.runtime();
        await runtime.ready;
        return runtime.listTasks(session.sessionId, session.workspaceId);
      }),
    /** 激活后先为本插件占着的会话各报一份队列快照（空队列也报，`held-queues.ts`）。 */
    publishHeldQueues: () =>
      publishHeldQueues({
        userId: ports.userId,
        docs: ports.docs,
        control: ports.control,
        task: (taskId, sessionId, workspaceId) =>
          ports.runtime().getTask(taskId, sessionId, workspaceId),
      }),
    quiesce(): void {
      host.close();
    },
  });
}

export type ExternalSessionInputs = ReturnType<typeof createExternalSessionInputs>;

/** 平台按注册顺序问的那个认领者；本插件这一代还没打开用户作用域时一句都不认领。 */
export function externalSessionInputContribution(
  current: () => ExternalSessionInputs | undefined,
): PluginSessionInputContribution {
  return sessionInputContribution({
    async claim(context) {
      return (await current()?.claim(context)) ?? { kind: 'unclaimed' };
    },
    queue: {
      async act(session, action, params, context) {
        const inputs = current();
        return inputs === undefined
          ? { ok: false, reason: 'not-found' }
          : inputs.act(session, action, params, context);
      },
    },
  });
}

async function boundOf(
  docs: DocStore,
  userId: string,
  session: PluginSessionRef,
): Promise<{ readonly bound: boolean; readonly binding?: ExternalSessionBinding }> {
  try {
    const binding = await readExternalBinding(docs, session.sessionId, { userId, ...session });
    return binding === undefined ? { bound: false } : { bound: true, binding };
  } catch {
    // 绑定读不出或作用域不符：宁可不当空白会话复用，也不把它当成一条干净的新会话。
    return { bound: true };
  }
}

/**
 * 模型优先绑定的会话展示事实（P1-a `engineBinding`）：「下一句交给谁」，界面据它恢复下拉与档位，
 * 并在被本插件持有时不收起模型与权限控件。`owner` 由平台按投影来源补上。
 */
function engineBindingOf(binding: ExternalSessionBinding | undefined) {
  const engineModel = binding?.engineModel;
  const engine = engineModel === undefined ? undefined : externalEngineOf(engineModel.engineId);
  if (engineModel === undefined || engine === undefined) {
    return undefined;
  }
  return {
    owner: EXTERNAL_AGENT_PLUGIN_ID,
    engineId: engine.id,
    ref: engineModel.ref,
    permission: engineModel.permission,
    label: engine.title,
  };
}

/** 固定引擎会话不能被当成空白会话复用。 */
export function externalSessionProjection(
  inputsOf: (userId: string) => ExternalSessionInputs | undefined,
  icons: readonly { readonly id: string; readonly src: string }[] = [],
): PluginSessionProjectionContribution {
  return sessionProjectionContribution({
    async project(context) {
      const session = context.session;
      const { bound, binding } = await boundOf(context.runtime.docs, context.userId, session);
      const engineBinding = engineBindingOf(binding);
      let executor: SessionExecutor | undefined;
      try {
        executor = await inputsOf(context.userId)?.sessionExecutor(session);
      } catch {
        // 来源暂不可读时不阻断整份会话清单，不可复用判据仍保留。
      }
      const icon = icons.find((one) => one.id === executor?.provider)?.src;
      if (!bound && executor === undefined) {
        return undefined;
      }
      return {
        // 会话头与回复头像用的执行者身份：名字取引擎名，品牌种子取提供方，图由清单的品牌图标解析。
        ...(executor === undefined
          ? {}
          : { executor: { name: executor.name, brand: executor.provider } }),
        ...(icon === undefined ? {} : { executorIcon: icon }),
        ...(bound ? { reusable: false as const } : {}),
        ...(engineBinding === undefined ? {} : { engineBinding }),
      };
    },
  });
}

/**
 * 宿主交来的 I/O 端口拼上本插件的会话输入：任务通知与越界权限都经平台会话控制端口。
 * 组合根没签发控制端口时，通知只记不报。
 */
export function withSessionInputs(
  host: ExternalRuntimeHostOptions,
  inputs: ExternalSessionInputs | undefined,
): ExternalRuntimeBaseOptions {
  return {
    ...host,
    notify: (task, event) => inputs?.observe(task, event),
    abortConversations: () => inputs?.quiesce(),
    ...(inputs === undefined ? {} : { permissionFor: inputs.permissionFor }),
  };
}
