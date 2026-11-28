import { ensureSession, bindInstanceMemory } from './execution-access.js';
import { randomUUID } from 'node:crypto';
import type { Companion, CompanionContext, DefinitionSnapshot } from './types.js';
import { COMPANIONS_PLUGIN_ID } from './types.js';
import { checkContext, companionOf, fail, request, revision, text } from './validation.js';

function snapshot(value: unknown): DefinitionSnapshot {
  const one = value as DefinitionSnapshot;
  if (one?.schemaVersion !== 1 || typeof one.hash !== 'string' || one.hash.length !== 64) {
    return fail('DEFINITION_UNAVAILABLE', '角色快照无法读取，请重新选择角色。');
  }
  const persona = one.persona;
  if (typeof persona?.body !== 'string' || !Array.isArray(persona.tools)) {
    return fail('DEFINITION_UNAVAILABLE', '角色内容不完整，请重新选择角色。');
  }
  if (Buffer.byteLength(persona.body) > 1024 * 1024) {
    return fail('DEFINITION_TOO_LARGE', '角色内容超过支持范围，请缩减后重试。');
  }
  return structuredClone(one);
}
export async function ensureMain(env: CompanionContext, id: string) {
  const one = companionOf(await env.store.read(), id);
  const agent = env.context.agent;
  if (agent === undefined) {
    fail('CAPABILITY_UNAVAILABLE', '当前宿主无法打开对话，请启用运行能力。');
  }
  checkContext(env.context);
  await ensureSession(env.context, env.workspaceId, one.canonicalSessionId);
  checkContext(env.context);
  if (!['active', 'provisioning', 'needs-attention'].includes(one.status)) {
    return { sessionId: one.canonicalSessionId, conversationId: one.conversationId };
  }
  await bindInstanceMemory(env.context, {
    id: one.id,
    workspaceId: env.workspaceId,
    sessionId: one.canonicalSessionId,
  });
  await agent.selectSummon(env.workspaceId, one.canonicalSessionId, {
    provider: COMPANIONS_PLUGIN_ID,
    id: one.id,
  });
  await env.store.update((state) => {
    const current = companionOf(state, id);
    if (current.status === 'provisioning' || current.status === 'needs-attention') {
      current.status = 'active';
    }
  });
  return { sessionId: one.canonicalSessionId, conversationId: one.conversationId };
}
export async function createCompanion(env: CompanionContext, params: Record<string, unknown>) {
  const name = text(params, 'name');
  const definitionId = text(params, 'definitionId');
  const requestId = text(params, 'requestId');
  const modelProfileId =
    params.modelProfileId === undefined ? undefined : text(params, 'modelProfileId');
  const result = await env.store.update(async (state) => {
    const key = `create:${requestId}`;
    const existing = state.requests[key];
    if (existing !== undefined) {
      return request(state, key, params, () => undefined) as unknown as Companion;
    }
    const peers = env.context.peers;
    if (peers === undefined) {
      fail('DEFINITION_UNAVAILABLE', '角色能力未连接，请启用后重试。');
    }
    const definition = snapshot(
      await peers.call(
        '@topos/plugin-team',
        'team.definitions.snapshot',
        { workspaceId: env.workspaceId, definitionId },
        { signal: env.context.signal },
      ),
    );
    checkContext(env.context);
    return request(state, key, params, () => {
      const one: Companion = {
        id: randomUUID(),
        ...(requestId === 'default-companion-v1' ? { builtin: true } : {}),
        name,
        revision: 1,
        workspaceId: env.workspaceId,
        definition,
        followed: false,
        canonicalSessionId: randomUUID(),
        conversationId: randomUUID(),
        status: 'provisioning',
        ...(modelProfileId === undefined ? {} : { modelProfileId }),
      };
      state.companions.push(one);
      state.conversations.push({
        id: one.conversationId,
        kind: 'main',
        name: one.name,
        participantIds: [one.id],
        revision: 1,
        status: 'active',
        sequence: 0,
        readSequence: 0,
        activity: ++state.activitySequence,
      });
      state.links.push({
        conversationId: one.conversationId,
        companionId: one.id,
        sessionId: one.canonicalSessionId,
      });
      return one;
    });
  });
  try {
    await ensureMain(env, result.id);
  } catch (error) {
    await env.store.update((state) => {
      const one = state.companions.find((candidate) => candidate.id === result.id);
      if (one?.status === 'provisioning') {
        one.status = 'needs-attention';
      }
    });
    throw error;
  }
  return companionOf(await env.store.read(), result.id);
}
export async function updateCompanion(env: CompanionContext, params: Record<string, unknown>) {
  return env.store.update((state) => {
    const one = companionOf(state, text(params, 'id'));
    return request(state, `update:${text(params, 'requestId')}`, params, () => {
      revision(one.revision, params.expectedRevision);
      one.name = text(params, 'name');
      if (params.modelProfileId === null) {
        delete one.modelProfileId;
      } else if (params.modelProfileId !== undefined) {
        one.modelProfileId = text(params, 'modelProfileId');
      }
      one.revision += 1;
      checkContext(env.context);
      return one;
    });
  });
}
