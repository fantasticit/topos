import type { CompanionContext } from './types.js';
import { companionOf, fail, text } from './validation.js';

export const COMPANION_MEMORY_METHODS = [
  'companions.memory.list',
  'companions.memory.create',
  'companions.memory.update',
  'companions.memory.remove',
  'companions.memory.background.get',
  'companions.memory.background.update',
] as const;
export async function companionMemory(
  env: CompanionContext,
  method: string,
  params: Record<string, unknown>,
) {
  const one = companionOf(await env.store.read(), text(params, 'companionId'));
  if (!env.context.peers) {
    fail('CAPABILITY_UNAVAILABLE', '记忆能力未连接，已有对话仍可继续。');
  }
  try {
    return await env.context.peers.call(
      '@topos/plugin-memory',
      method.replace('companions.memory.', 'memory.instances.'),
      {
        ...params,
        workspaceId: env.workspaceId,
        scope: { kind: 'instance', owner: '@topos/plugin-companions', instanceId: one.id },
      },
      { signal: env.context.signal },
    );
  } catch (error) {
    if ((error as { code?: string }).code === 'PLUGIN_PEER_UNAVAILABLE') {
      fail('CAPABILITY_UNAVAILABLE', '记忆能力未连接，已有对话仍可继续。');
    }
    throw error;
  }
}
