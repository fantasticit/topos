import { openComment } from './comments.js';
import { companionMemory, COMPANION_MEMORY_METHODS } from './instance-memory.js';
import {
  ensureDefaultCompanion,
  ensureDefaultRole,
  primaryCompanionId,
} from './default-companion.js';
import { avatarOf } from './session-identity.js';
import { sidebar, definitions } from './ui-projection.js';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import type { CompanionContext } from './types.js';
import { companionStore } from './store.js';
import { checkContext, companionOf, conversationOf, fail, text } from './validation.js';
import { createCompanion, ensureMain, updateCompanion, resetCompanion } from './instances.js';
import {
  createConversation,
  ensureThread,
  markRead,
  react,
  readConversation,
  sendMessage,
} from './conversations.js';
import { acceptHandoff, handoffStatus } from './handoff.js';
import { roster, follow } from './roster.js';
import { TurnExecutor, type TurnExecutionQueue } from './executor.js';
import { setStatus } from './lifecycle.js';
import {
  localConnection,
  resourceAvailability,
  unavailable,
  type CompanionResourceAdapters,
} from './resources.js';

export const COMPANION_CONTROL_METHODS = [
  ...COMPANION_MEMORY_METHODS,
  'companions.comment',
  'companions.reset',
  'companions.tools',
  'companions.sidebar',
  'companions.definitions',
  'companions.import-availability',
  'companions.create',
  'companions.list',
  'companions.roster',
  'companions.follow',
  'companions.get',
  'companions.update',
  'companions.ensure-main',
  'companions.set-status',
  'companions.resources',
  'companions.connection',
  'companions.transfer',
  'companions.import',
  'conversations.create',
  'conversations.list',
  'conversations.get',
  'conversations.ensure-thread',
  'conversations.send',
  'conversations.read',
  'conversations.react',
  'conversations.recover',
  'conversations.stop',
  'handoff.accept',
  'handoff.status',
  'handoff.cancel',
] as const;
interface Entry {
  env: CompanionContext;
  executor: TurnExecutor;
}
async function environment(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<CompanionContext> {
  checkContext(context);
  const { runtime, userId, workspace } = context;
  const workspaceId =
    params.workspaceId === undefined ? context.workspaceId : text(params, 'workspaceId');
  if (runtime === undefined || userId === undefined || workspaceId === undefined) {
    return fail('WORKSPACE_REQUIRED', '请先选择工作区，确认本机数据能力可用。');
  }
  if (workspace?.contextOf === undefined) {
    fail('CAPABILITY_UNAVAILABLE', '工作区能力未连接，请恢复后重试。');
  }
  await workspace.contextOf(workspaceId);
  checkContext(context);
  return {
    context,
    store: companionStore(runtime.docs, userId, workspaceId, () => checkContext(context)),
    userId,
    workspaceId,
  };
}
async function dispatchCompanions(
  entry: Entry,
  method: string,
  params: Record<string, unknown>,
  adapters: CompanionResourceAdapters,
): Promise<unknown> {
  const { env, executor } = entry;
  if (['companions.sidebar', 'companions.list', 'companions.roster'].includes(method)) {
    await ensureDefaultCompanion(env);
  }
  const state = await env.store.read();
  switch (method) {
    case 'companions.reset':
      return resetCompanion(env, params);
    case 'companions.sidebar':
      return sidebar(env);
    case 'companions.definitions':
      return definitions(env);
    case 'companions.import-availability':
      return { available: adapters.imports !== undefined };
    case 'companions.create':
      if (params.definitionId === undefined) {
        await ensureDefaultRole(env);
        return createCompanion(env, { ...params, definitionId: 'meyli-default' });
      }
      return createCompanion(env, params);
    case 'companions.list':
      return state.companions
        .filter((one) => one.status !== 'deleted' && one.status !== 'provisioning')
        .map((one) => ({
          ...one,
          productIdentity: one.id === primaryCompanionId(state),
          avatar: avatarOf(one),
        }));
    case 'companions.roster':
      return roster(env);
    case 'companions.follow':
      return follow(env, params);
    case 'companions.get':
      return companionOf(state, text(params, 'id'));
    case 'companions.update':
      return updateCompanion(env, params);
    case 'companions.ensure-main':
      return ensureMain(env, text(params, 'id'));
    case 'companions.set-status':
      return setStatus(env, executor, params);
    case 'companions.resources': {
      const one = companionOf(state, text(params, 'id'));
      return resourceAvailability(adapters, { companionId: one.id, workspaceId: env.workspaceId });
    }
    case 'companions.connection':
      return localConnection();
    case 'companions.import':
      return (
        adapters.imports?.read({ companionId: '', workspaceId: env.workspaceId }) ?? unavailable()
      );
    case 'companions.transfer':
      return unavailable();
    default:
      return fail('METHOD_NOT_FOUND', '此操作不可用，请更新后重试。');
  }
}
async function dispatchConversations(
  entry: Entry,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const { env, executor } = entry;
  switch (method) {
    case 'conversations.create':
      return createConversation(env, params);
    case 'conversations.list':
      return (await env.store.read()).conversations;
    case 'conversations.get':
      return readConversation(env, text(params, 'id'), params.before);
    case 'conversations.ensure-thread':
      return ensureThread(env, params);
    case 'conversations.send': {
      if (
        env.context.agent === undefined &&
        !(Array.isArray(params.responders) && params.responders.length === 0)
      ) {
        unavailable();
      }
      const result = await sendMessage(env, params);
      await executor.advance();
      const turn = (await env.store.read()).turns.find((one) => one.id === result.turn.id)!;
      return { ...result, turn };
    }
    case 'conversations.read':
      return markRead(env, params);
    case 'conversations.react':
      return react(env, params);
    case 'conversations.stop':
      await executor.stop(text(params, 'id'));
      return readConversation(env, text(params, 'id'));
    case 'conversations.recover':
      if (params.id !== undefined) {
        conversationOf(await env.store.read(), text(params, 'id'));
      }
      await executor.advance();
      return params.id === undefined
        ? { recovered: true }
        : readConversation(env, text(params, 'id'));
    default:
      return fail('METHOD_NOT_FOUND', '此操作不可用，请更新后重试。');
  }
}
async function dispatchHandoff(
  entry: Entry,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'handoff.accept') {
    return acceptHandoff(entry.env, entry.executor, params);
  }
  const id = text(params, 'handoffId');
  const receipt = await handoffStatus(entry.env, id);
  if (method === 'handoff.cancel') {
    await entry.executor.stop(receipt.conversationId, id);
  } else if (method === 'handoff.status') {
    await entry.executor.advance();
  } else {
    fail('METHOD_NOT_FOUND', '此操作不可用，请更新后重试。');
  }
  return handoffStatus(entry.env, id);
}
export function createCompanionControl(adapters: CompanionResourceAdapters = {}) {
  const entries = new WeakMap<object, Map<string, TurnExecutionQueue>>();
  return controlContribution(
    COMPANION_CONTROL_METHODS,
    async (context, method, params) => {
      const env = await environment(context, params);
      let byKey = entries.get(context.runtime!);
      if (byKey === undefined) {
        byKey = new Map();
        entries.set(context.runtime!, byKey);
      }
      const key = JSON.stringify([env.userId, env.workspaceId]);
      let queue = byKey.get(key);
      if (queue === undefined) {
        queue = { pending: Promise.resolve() };
        byKey.set(key, queue);
      }
      // 只共享执行顺序；身份、取消信号与作用域始终属于本次调用。
      const entry = { env, executor: new TurnExecutor(env, queue) };

      let result: unknown;
      if (method === 'companions.comment') {
        result = await openComment(env, params);
      } else if (method === 'companions.tools') {
        result = await availableTools(env);
      } else if (method.startsWith('companions.memory.')) {
        result = await companionMemory(env, method, params);
      } else if (method.startsWith('companions.')) {
        result = await dispatchCompanions(entry, method, params, adapters);
      } else if (method.startsWith('conversations.')) {
        result = await dispatchConversations(entry, method, params);
      } else {
        result = await dispatchHandoff(entry, method, params);
      }
      checkContext(context);
      return result;
    },
    { dataScope: 'user' },
  );
}

async function availableTools(env: CompanionContext) {
  return env.context.agent?.listTools?.(env.workspaceId) ?? [];
}
