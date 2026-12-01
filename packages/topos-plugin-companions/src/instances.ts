import { primaryCompanionId } from './product-identity.js';
import { validateToolPreference } from './tool-preferences.js';
import { imageParam } from './avatar-image.js';
import { DEFAULT_NAME, DEFAULT_INSTRUCTIONS, DEFAULT_GREETING } from './profile-defaults.js';
import { ensureSession, bindInstanceMemory } from './execution-access.js';
import { createHash, randomUUID } from 'node:crypto';
import { identityOf } from './session-identity.js';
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
  let one = companionOf(await env.store.read(), id);
  if (!one.greeting) {
    one.greeting = `您好{称呼}，我是${one.name}。您可以直接告诉我需要协助的事情。`;
    await env.store.update((state) => {
      companionOf(state, id).greeting = one.greeting!;
    });
  }
  const agent = env.context.agent;
  if (agent === undefined) {
    fail('CAPABILITY_UNAVAILABLE', '当前宿主无法打开对话，请启用运行能力。');
  }
  checkContext(env.context);
  if (
    agent.restoreSession &&
    !(await agent.restoreSession(one.canonicalSessionId, env.workspaceId)) &&
    one.status !== 'provisioning'
  ) {
    const previousId = one.canonicalSessionId;
    one = await env.store.update((state) => {
      const current = companionOf(state, id);
      if (current.canonicalSessionId === previousId) {
        current.canonicalSessionId = randomUUID();
        current.revision++;
        const link = state.links.find((item) => item.sessionId === previousId);
        if (link) {
          link.sessionId = current.canonicalSessionId;
        }
      }
      return current;
    });
  }
  await ensureSession(env.context, env.workspaceId, one.canonicalSessionId);
  checkContext(env.context);
  const live = agent.session(one.canonicalSessionId);
  if (live && ['running', 'queued', 'needs-input'].includes(live.phase)) {
    return { sessionId: one.canonicalSessionId, conversationId: one.conversationId };
  }
  if (!['active', 'provisioning', 'needs-attention'].includes(one.status)) {
    await initializeMain(env, one);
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
  await initializeMain(env, one);
  return { sessionId: one.canonicalSessionId, conversationId: one.conversationId };
}
async function initializeMain(env: CompanionContext, one: Companion) {
  if (env.context.agent?.initializeSession) {
    const profile = await env.context.userProfile?.read();
    const primary = one.id === primaryCompanionId(await env.store.read());
    const greeting = primary
      ? undefined
      : one.greeting?.replace(
          '{称呼}',
          profile?.displayName?.trim() ? `，${profile.displayName.trim()}` : '',
        );
    await env.context.agent.initializeSession(one.canonicalSessionId, env.workspaceId, {
      presentation: {
        title: primary ? '梅莉' : one.name,
        identity: identityOf({ ...one, productIdentity: primary }),
        hidden: true,
        reusable: false,
      },
      greeting,
    });
  }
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
    await validateToolPreference(env, params.tools);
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
        greeting:
          typeof params.greeting === 'string'
            ? text(params, 'greeting', 16384)
            : `您好，我是${name}。您可以直接告诉我需要协助的事情。`,
        ...(typeof params.avatar === 'string' ? { avatar: imageParam(params) } : {}),
        revision: 1,
        workspaceId: env.workspaceId,
        definition,
        followed: false,
        canonicalSessionId: randomUUID(),
        conversationId: randomUUID(),
        status: 'provisioning',
        ...(modelProfileId === undefined ? {} : { modelProfileId }),
      };
      if (params.tools === null) {
        delete one.toolNames;
      } else if (Array.isArray(params.tools)) {
        one.toolNames = [...new Set(params.tools as string[])];
      }
      if (typeof params.instructions === 'string' && params.instructions.trim()) {
        one.definition.persona.body = text(params, 'instructions', 16384);
        one.definition.hash = createHash('sha256')
          .update(JSON.stringify(one.definition.persona))
          .digest('hex');
      }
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
export async function resetCompanion(env: CompanionContext, params: Record<string, unknown>) {
  const one = companionOf(await env.store.read(), text(params, 'id'));
  if (!one.builtin) {
    fail('INVALID_PARAMS', '仅默认伙伴可以恢复初始资料。');
  }
  const reset = await env.store.update((state) =>
    request(state, `reset:${text(params, 'requestId')}`, params, () => {
      const current = companionOf(state, one.id);
      revision(current.revision, params.expectedRevision);
      current.name = DEFAULT_NAME;
      current.greeting = DEFAULT_GREETING;
      delete current.avatar;
      delete current.toolNames;
      current.definition.persona.body = DEFAULT_INSTRUCTIONS;
      current.definition.hash = createHash('sha256')
        .update(JSON.stringify(current.definition.persona))
        .digest('hex');
      const previousSessionId = current.canonicalSessionId;
      current.canonicalSessionId = randomUUID();
      current.status = 'provisioning';
      const link = state.links.find((item) => item.sessionId === previousSessionId);
      if (link) {
        link.sessionId = current.canonicalSessionId;
      }
      current.revision += 1;
      return current;
    }),
  );
  await ensureMain(env, reset.id);
  return companionOf(await env.store.read(), reset.id);
}
export async function updateCompanion(env: CompanionContext, params: Record<string, unknown>) {
  const previous = companionOf(await env.store.read(), text(params, 'id'));
  await validateToolPreference(env, params.tools, previous.toolNames);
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
      if (params.tools === null) {
        delete one.toolNames;
      } else if (Array.isArray(params.tools)) {
        one.toolNames = [...new Set(params.tools as string[])];
      }
      if (typeof params.instructions === 'string') {
        one.definition.persona.body = text(params, 'instructions', 16384);
        one.definition.hash = createHash('sha256')
          .update(JSON.stringify(one.definition.persona))
          .digest('hex');
      }
      if (params.avatar === null) {
        delete one.avatar;
      } else if (typeof params.avatar === 'string') {
        one.avatar = imageParam(params);
      }
      if (typeof params.greeting === 'string') {
        one.greeting = text(params, 'greeting', 16384);
      }
      one.revision += 1;
      checkContext(env.context);
      return one;
    });
  });
}
