import type { CompanionContext, HandoffReceipt } from './types.js';
import type { TurnExecutor } from './executor.js';
import { sendMessage } from './conversations.js';
import { companionOf, conversationOf, fail, text } from './validation.js';

export async function acceptHandoff(
  env: CompanionContext,
  executor: TurnExecutor,
  params: Record<string, unknown>,
) {
  const companionId = text(params, 'companionId');
  const state = await env.store.read();
  companionOf(state, companionId);
  const conversation = conversationOf(state, text(params, 'conversationId'));
  if (!conversation.participantIds.includes(companionId)) {
    fail('INVALID_MEMBERS', '伙伴不属于该对话，不能接收本次转交。');
  }
  if (
    params.attachmentRefs !== undefined &&
    (!Array.isArray(params.attachmentRefs) || params.attachmentRefs.length > 0)
  ) {
    fail('CAPABILITY_UNAVAILABLE', '附件交接尚未接入，请先使用文字交接。');
  }
  const { turn } = await sendMessage(env, {
    ...params,
    requestId: `handoff:${text(params, 'requestId')}`,
    responders: [companionId],
  });
  await executor.advance();
  return handoffStatus(env, turn.id);
}
export async function handoffStatus(
  env: CompanionContext,
  handoffId: string,
): Promise<HandoffReceipt> {
  const state = await env.store.read();
  const turn =
    state.turns.find((one) => one.id === handoffId) ?? fail('NOT_FOUND', '转交记录不存在。');
  return {
    handoffId: turn.id,
    receiptId: turn.id,
    ...(turn.steps[0] === undefined ? {} : { inputId: turn.steps[0].inputId }),
    conversationId: turn.conversationId,
    status: turn.status,
    ...(turn.problem === undefined ? {} : { problem: turn.problem }),
    messages: state.messages.filter((one) => one.turnId === turn.id),
  };
}
