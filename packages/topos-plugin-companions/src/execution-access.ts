import type { PluginControlContext } from '@topos/plugin-node-api';
import { fail } from './validation.js';

const sessionQueues = new WeakMap<object, Map<string, Promise<void>>>();

/** 默认记忆会自动注入用户/工作区内容；实例隔离契约缺席时必须在模型调用前封口。 */
export async function bindInstanceMemory(
  context: PluginControlContext,
  instance?: { id: string; workspaceId: string; sessionId: string },
): Promise<void> {
  const enabled = await context.capabilities?.isEnabled('memory');
  const available = await context.capabilities?.isAvailable?.('memory');
  if (enabled === false && available !== true) {
    return;
  }
  if (context.peers === undefined || instance === undefined) {
    fail('RESOURCE_ISOLATION_UNAVAILABLE', '无法确认独立记忆范围，请重新打开对话后重试。');
  }
  try {
    const scope = { kind: 'instance', owner: '@topos/plugin-companions', instanceId: instance.id };
    const binding = await context.peers.call<{ scope?: typeof scope }>(
      '@topos/plugin-memory',
      'memory.instances.bind',
      {
        workspaceId: instance.workspaceId,
        sessionId: instance.sessionId,
        scope,
      },
      { signal: context.signal },
    );
    if (
      binding.scope?.kind !== scope.kind ||
      binding.scope.owner !== scope.owner ||
      binding.scope.instanceId !== scope.instanceId
    ) {
      fail('RESOURCE_ISOLATION_UNAVAILABLE', '独立记忆范围无法确认，请重新打开对话后重试。');
    }
  } catch (error) {
    if ((error as { code?: string }).code !== 'PLUGIN_PEER_UNAVAILABLE') {
      throw error;
    }
  }
}

export async function assertExecutionAccess(
  context: PluginControlContext,
  modelProfileId?: string,
  instance?: { id: string; workspaceId: string; sessionId: string },
) {
  await bindInstanceMemory(context, instance);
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
