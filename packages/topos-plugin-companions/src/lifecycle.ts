import type { CompanionContext, CompanionStatus } from './types.js';
import type { TurnExecutor } from './executor.js';
import { companionOf, fail, request, revision, text } from './validation.js';

export async function setStatus(
  env: CompanionContext,
  executor: TurnExecutor,
  params: Record<string, unknown>,
) {
  const id = text(params, 'id');
  const target = params.status as CompanionStatus;
  if (!['active', 'paused', 'archived', 'deleted'].includes(target)) {
    fail('INVALID_PARAMS', '伙伴状态无效。');
  }
  await env.store.update((state) => {
    const one =
      state.companions.find((candidate) => candidate.id === id) ??
      fail('NOT_FOUND', '伙伴不存在。');
    const key = `status:${text(params, 'requestId')}`;
    if (one.status === 'deleted' && state.requests[key] === undefined) {
      fail('NOT_FOUND', '伙伴已删除。');
    }
    request(state, key, params, () => {
      if (one.builtin && target === 'deleted') {
        fail('DEFAULT_PROTECTED', '默认伙伴不能删除，可在设置中重置资料。');
      }
      revision(one.revision, params.expectedRevision);
      if (target === 'active') {
        if (one.status === 'archived') {
          fail('COMPANION_ARCHIVED', '归档伙伴不再自动恢复执行。');
        }
        one.status = 'active';
      } else {
        one.status = 'pausing';
      }
      one.revision += 1;
      return { id, target };
    });
  });
  if (target !== 'active') {
    const state = await env.store.read();
    const existing = state.companions.find((one) => one.id === id)!;
    if (existing.status === 'deleted') {
      return existing;
    }
    for (const one of state.conversations.filter((one) => one.participantIds.includes(id))) {
      await executor.stop(one.id);
    }
    await env.store.update((current) => {
      const one = companionOf(current, id);
      const busy = current.turns.some(
        (turn) =>
          turn.steps.some((step) => step.companionId === id) &&
          ['queued', 'running', 'needs-input', 'needs-attention', 'stopping'].includes(turn.status),
      );
      if (!busy) {
        one.status = target;
        if (target === 'deleted') {
          current.conversations
            .filter((c) => c.participantIds.includes(id))
            .forEach((c) => {
              c.status = 'archived';
            });
        }
      }
    });
  }
  const state = await env.store.read();
  return state.companions.find((one) => one.id === id)!;
}
