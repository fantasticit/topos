import type { PluginControlContext } from '@topos/plugin-node-api';
import { fail } from './validation.js';

const sessionQueues = new WeakMap<object, Map<string, Promise<void>>>();

/** 默认记忆会自动注入用户/工作区内容；实例隔离契约缺席时必须在模型调用前封口。 */
export async function assertExecutionAccess(
  context: PluginControlContext,
  modelProfileId?: string,
): Promise<void> {
  let sharedMemory: boolean | undefined;
  if (context.capabilities?.isAvailable !== undefined) {
    sharedMemory = await context.capabilities.isAvailable('memory');
  } else if (context.peers !== undefined) {
    try {
      await context.peers.call('@topos/plugin-memory', 'memory.settings.read', {});
      sharedMemory = true;
    } catch (error) {
      if ((error as { code?: string }).code === 'PLUGIN_PEER_UNAVAILABLE') {
        sharedMemory = false;
      }
    }
  }
  if (sharedMemory !== false) {
    fail(
      'RESOURCE_ISOLATION_UNAVAILABLE',
      '当前记忆能力尚未提供独立隔离。请先停用记忆能力，或在隔离接口接入后重试；已有记录仍可阅读。',
    );
  }
  await context.models?.require(modelProfileId);
}

/** 已打开会话不能再次创建，否则真实宿主会拒绝并可能影响在途运行。 */
export async function ensureSession(
  context: PluginControlContext,
  workspaceId: string,
  sessionId: string,
): Promise<void> {
  const agent = context.agent;
  if (agent === undefined) {
    fail('CAPABILITY_UNAVAILABLE', '运行能力未连接。');
  }
  let queues = sessionQueues.get(agent);
  if (queues === undefined) {
    queues = new Map();
    sessionQueues.set(agent, queues);
  }
  const key = JSON.stringify([workspaceId, sessionId]);
  const pending = (queues.get(key) ?? Promise.resolve()).then(async () => {
    const existing = agent.session(sessionId);
    if (existing !== undefined) {
      if (existing.workspaceId !== workspaceId) {
        fail('SESSION_SCOPE_MISMATCH', '对话归属与当前工作区不一致。');
      }
      return;
    }
    await agent.createSession(sessionId, workspaceId);
  });
  queues.set(
    key,
    pending.catch(() => undefined),
  );
  await pending;
}
