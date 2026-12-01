import { primaryCompanionId } from './product-identity.js';
export { primaryCompanionId } from './product-identity.js';
import { DEFAULT_INSTRUCTIONS, DEFAULT_GREETING } from './profile-defaults.js';
import type { CompanionContext } from './types.js';
import { createCompanion } from './instances.js';
import { fail } from './validation.js';

const DEFINITION_ID = 'meyli-default';
const REQUEST_ID = 'default-companion-v1';
const pending = new WeakMap<object, Map<string, Promise<void>>>();

export async function ensureDefaultCompanion(env: CompanionContext): Promise<void> {
  const state = await env.store.read();
  const id = primaryCompanionId(state);
  if (id) {
    if (!state.primaryCompanionId) {
      await env.store.update((current) => {
        current.primaryCompanionId = primaryCompanionId(current);
      });
    }
    return;
  }
  const runtime = env.context.runtime!;
  const key = JSON.stringify([env.userId, env.workspaceId]);
  const entries = pending.get(runtime) ?? new Map<string, Promise<void>>();
  pending.set(runtime, entries);
  const existing = entries.get(key);
  if (existing) {
    return existing;
  }
  const work = provision(env);
  entries.set(key, work);
  try {
    await work;
    await env.store.update((current) => {
      current.primaryCompanionId = primaryCompanionId(current);
    });
  } finally {
    entries.delete(key);
  }
}

export async function ensureDefaultRole(env: CompanionContext) {
  const peers = env.context.peers;
  if (!peers) {
    fail('DEFINITION_UNAVAILABLE', '角色能力未连接，请启用后重试。');
  }
  const result = await peers.call<{ profiles?: { id: string }[] }>(
    '@topos/plugin-team',
    'team.agents.list',
    { workspaceId: env.workspaceId },
    { signal: env.context.signal },
  );
  if (!result.profiles?.some((one) => one.id === DEFINITION_ID)) {
    await peers.call(
      '@topos/plugin-team',
      'team.agents.save',
      {
        workspaceId: env.workspaceId,
        profile: {
          id: DEFINITION_ID,
          displayName: '梅莉',
          description: '本机 AI 负责人',
          instructions: DEFAULT_INSTRUCTIONS,
          expert: DEFINITION_ID,
          tools: [],
          runtime: { kind: 'topos' },
          writable: false,
        },
      },
      { signal: env.context.signal },
    );
  }
}

async function provision(env: CompanionContext) {
  await ensureDefaultRole(env);
  try {
    await createCompanion(env, {
      name: '梅莉',
      definitionId: DEFINITION_ID,
      requestId: REQUEST_ID,
      greeting: DEFAULT_GREETING,
    });
  } catch (error) {
    // 档案已落盘时保留需要处理状态；下次打开同一对话重试，不另建实例。
    if (!primaryCompanionId(await env.store.read())) {
      throw error;
    }
  }
}
