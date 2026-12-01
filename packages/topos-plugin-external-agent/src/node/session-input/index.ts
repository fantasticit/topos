/**
 * **本插件的会话输入认领（U19）与会话展示（U20）**：模型优先选中的引擎与固定引擎会话都在主模型
 * 之前由这里认领；认领之后经平台签发的会话控制端口汇报相位、提问、停止与队列，平台不认识外部
 * 任务或绑定。对话里的 `@` 直接调度已删（D01），升级前留下的那种输入在这里拒收；交接与团队成员
 * 产生的对话任务仍由 `conversation.ts` 跟踪收场。
 */
import { randomUUID } from 'node:crypto';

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

import { inputTaskAuthorizer } from '../../authorization.js';
import { hasLegacyAgentAddress, type ConversationCommand } from '../../conversation.js';
import type { ProviderEvent } from '../../ports.js';
import { sessionCacheKey } from '../../scope.js';
import type { ExternalSummonPorts } from '../../plugin-lifecycle.js';
import { externalEngineOf } from '../../engine/engines.js';
import { EXTERNAL_AGENT_PLUGIN_ID } from '../../session-events.js';
import { readExternalBinding, type ExternalSessionBinding } from '../../session-binding.js';
import { releaseExternalSummonSession } from '../../summon-session.js';
import type { AuthorizeTask, ExternalTask } from '../../task-types.js';
import {
  bindingForRoutedInput,
  CANCELLED_SUBMISSION,
  createBoundSessionInputs,
} from './bound-session.js';
import { createExternalSessionInputContext, type ExternalSessionInputPorts } from './context.js';
import { createConversationInputs } from './conversation.js';
import { enginePermissionPort } from './engine-permission.js';
import { publishHeldQueues } from './held-queues.js';
import { actOnExternalQueue } from './queue.js';
import type { ExternalRuntimeBaseOptions, ExternalRuntimeHostOptions } from '../host-runtime.js';

export const EXTERNAL_SESSION_INPUT_ID = 'external-session-input';
export const EXTERNAL_SESSION_PROJECTION_ID = 'external-session';

/** 对话任务的委派会话：本插件按需打开的内部日志，不进会话列表。 */
function delegatedSessionIndex(runtime: ExternalSessionInputPorts['runtime']) {
  const known = new Set<string>();
  let loading: Promise<void> | undefined;
  const note = (task: ExternalTask) => {
    if (task.delivery === 'conversation') {
      known.add(sessionCacheKey(task.workspaceId, task.sessionId));
    }
  };
  return {
    note,
    async has(session: PluginSessionRef): Promise<boolean> {
      loading ??= (async () => {
        const facade = runtime();
        await facade.ready;
        for (const task of await facade.listTasks()) {
          note(task);
        }
      })();
      try {
        await loading;
      } catch {
        /*
         * 任务索引暂时读不出（例如恢复失败）：这一次不隐藏，下一次列表再重读。会话列表
         * 不能因为本插件的索引故障整份读不出来。
         */
        loading = undefined;
      }
      return known.has(sessionCacheKey(session.workspaceId, session.sessionId));
    },
  };
}

export function createExternalSessionInputs(ports: ExternalSessionInputPorts) {
  const host = createExternalSessionInputContext(ports);
  const bound = createBoundSessionInputs(host);
  const conversations = createConversationInputs(host);
  const delegated = delegatedSessionIndex(ports.runtime);
  const sourceChanged = createSessionSourceNotifier(ports.userId, ports.onSessionSourceChanged);
  return Object.freeze({
    async claim(context: PluginSessionInputContext): Promise<PluginSessionInputClaim> {
      // 选了本插件的引擎行：没有绑定就以这一句落模型优先绑定（首句即绑定）。
      const binding = await bindingForRoutedInput(host, context.session, context.input.engine);
      if (binding !== undefined) {
        return bound.claim(context, binding);
      }
      // `@` 派发已删（D01）：升级前的草稿与排队项一律拒收，不派发、不排队，也不交回平台落主模型。
      if (hasLegacyAgentAddress(context.input.text)) {
        throw new Error(CANCELLED_SUBMISSION);
      }
      return { kind: 'unclaimed' };
    },
    act: (
      session: PluginSessionRef,
      action: PluginSessionQueueAction,
      params: PluginSessionQueueParams,
      context: PluginSessionQueueContext,
    ) => actOnExternalQueue(host, session, action, params, context),
    /** 运行时的任务通知：先记索引，再分别交给固定引擎与对话两条路。 */
    observe(task: ExternalTask, event?: ProviderEvent): void {
      delegated.note(task);
      sourceChanged(task);
      bound.observe(task, event);
      conversations.observe(task, event);
    },
    /** 新参与者沿用既有任务授权卡，不借用源任务的权限；卡片停在任务所属的对话里。 */
    authorizeHandoff: (async (authorization) => {
      const session = {
        sessionId: authorization.task.ownerSessionId,
        workspaceId: authorization.task.workspaceId,
      };
      if (!host.hold(session)) {
        return false;
      }
      return inputTaskAuthorizer((request) => host.ask(session, request))(authorization);
    }) satisfies AuthorizeTask,
    /** 引擎会话执行方经平台申请越界权限（`engine-permission.ts`）；别的任务没有。 */
    permissionFor: (task: ExternalTask) => enginePermissionPort(host, task),
    sessionExecutor: (session: PluginSessionRef) =>
      sessionExecutorOf(ports.docs, ports.userId, session, async () => {
        const runtime = ports.runtime();
        await runtime.ready;
        return runtime.listTasks(session.sessionId, session.workspaceId);
      }),
    isDelegated: (session: PluginSessionRef) => delegated.has(session),
    /** 激活后先为本插件占着的会话各报一份队列快照（空队列也报，`held-queues.ts`）。 */
    publishHeldQueues: () =>
      publishHeldQueues({
        userId: ports.userId,
        docs: ports.docs,
        control: ports.control,
        task: (taskId, sessionId, workspaceId) =>
          ports.runtime().getTask(taskId, sessionId, workspaceId),
      }),
    async quiesce(): Promise<void> {
      host.close();
      await conversations.quiesce();
    },
  });
}

export type ExternalSessionInputs = ReturnType<typeof createExternalSessionInputs>;

/** 对话任务的委派会话标识；内部日志由本插件按需打开，不创建另一条用户任务。 */
export async function createConversationChild(request: ConversationCommand): Promise<string> {
  return `${request.ownerSessionId}--external-${randomUUID()}`;
}

/** 平台按注册顺序问的那个认领者；本插件这一代还没打开用户作用域时一句都不认领。 */
export function externalSessionInputContribution(
  current: () => ExternalSessionInputs | undefined,
  summonPorts: () => ExternalSummonPorts | undefined = () => undefined,
): PluginSessionInputContribution {
  return sessionInputContribution({
    async claim(context) {
      return (await current()?.claim(context)) ?? { kind: 'unclaimed' };
    },
    // 平台收回召唤来的会话（召唤提供方停用时）：解绑并掐掉在飞的任务。
    release: (context) => releaseExternalSummonSession(summonPorts(), context.session),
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
 * 并在被本插件持有时不收起模型与权限控件。召唤与同伴建的绑定不投。`owner` 由平台按投影来源补上。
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

/** 委派会话不进列表；固定引擎会话不能被当成空白会话复用。 */
export function externalSessionProjection(
  inputsOf: (userId: string) => ExternalSessionInputs | undefined,
  icons: readonly { readonly id: string; readonly src: string }[] = [],
): PluginSessionProjectionContribution {
  return sessionProjectionContribution({
    async project(context) {
      const session = context.session;
      const hidden = (await inputsOf(context.userId)?.isDelegated(session)) === true;
      const { bound, binding } = await boundOf(context.runtime.docs, context.userId, session);
      const engineBinding = engineBindingOf(binding);
      let executor: SessionExecutor | undefined;
      try {
        executor = await inputsOf(context.userId)?.sessionExecutor(session);
      } catch {
        // 来源暂不可读时不阻断整份会话清单，隐藏与不可复用判据仍保留。
      }
      const icon = icons.find((one) => one.id === executor?.provider)?.src;
      if (!hidden && !bound && executor === undefined) {
        return undefined;
      }
      return {
        // 会话头与回复头像用的执行者身份：名字取档案名，品牌种子取提供方，图由清单的品牌图标解析。
        ...(executor === undefined
          ? {}
          : { executor: { name: executor.name, brand: executor.provider } }),
        ...(icon === undefined ? {} : { executorIcon: icon }),
        ...(hidden ? { hidden: true as const } : {}),
        ...(bound ? { reusable: false as const } : {}),
        ...(engineBinding === undefined ? {} : { engineBinding }),
      };
    },
  });
}

/**
 * 宿主交来的 I/O 端口拼上本插件的会话输入：任务通知、交接授权与对话收场都经平台会话
 * 控制端口。组合根没签发控制端口（例如命令行）时，通知只记不报、交接一律不授权。
 */
export function withSessionInputs(
  host: ExternalRuntimeHostOptions,
  inputs: ExternalSessionInputs | undefined,
): ExternalRuntimeBaseOptions {
  return {
    ...host,
    createConversationChild,
    notify: (task, event) => inputs?.observe(task, event),
    abortConversations: () => inputs?.quiesce(),
    ...(inputs === undefined
      ? {}
      : { authorizeHandoff: inputs.authorizeHandoff, permissionFor: inputs.permissionFor }),
  };
}
