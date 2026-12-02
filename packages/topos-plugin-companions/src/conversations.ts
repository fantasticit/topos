import { randomUUID } from 'node:crypto';
import type { CompanionContext, Conversation, Message, State, Turn } from './types.js';
import {
  active,
  companionOf,
  conversationOf,
  editable,
  fail,
  request,
  strings,
  text,
  checkContext,
} from './validation.js';

export async function createConversation(env: CompanionContext, params: Record<string, unknown>) {
  return env.store.update((state) =>
    request(state, `conversation:${text(params, 'requestId')}`, params, () => {
      const ids = strings(params.participantIds);
      ids.forEach((id) => active(companionOf(state, id)));
      if (params.kind !== 'group' && params.kind !== 'direct') {
        fail('INVALID_PARAMS', '请选择群聊或伙伴间私聊。');
      }
      if (ids.length < 2 || (params.kind === 'direct' && ids.length !== 2)) {
        fail('INVALID_PARAMS', '请选择两至六位伙伴，私聊必须恰好两位。');
      }
      if (params.kind === 'direct') {
        ids.sort();
        const existing = state.conversations.find(
          (one) => one.kind === 'direct' && one.participantIds.join() === ids.join(),
        );
        if (existing !== undefined) {
          return existing;
        }
      }
      const one: Conversation = {
        id: randomUUID(),
        kind: params.kind,
        name: params.kind === 'group' ? text(params, 'name') : '',
        participantIds: ids,
        revision: 1,
        status: 'active',
        sequence: 0,
        readSequence: 0,
        activity: ++state.activitySequence,
      };
      checkContext(env.context);
      state.conversations.push(one);
      return one;
    }),
  );
}
export async function ensureThread(env: CompanionContext, params: Record<string, unknown>) {
  return env.store.update((state) =>
    request(state, `thread:${text(params, 'requestId')}`, params, () => {
      const parent = editable(state, text(params, 'conversationId'));
      if (parent.kind === 'thread') {
        fail('INVALID_PARAMS', '话题不能再创建嵌套话题。');
      }
      const rootMessageId = text(params, 'rootMessageId');
      if (
        !state.messages.some((one) => one.conversationId === parent.id && one.id === rootMessageId)
      ) {
        fail('INVALID_QUOTE', '原消息不属于当前对话，请重新选择。');
      }
      const existing = state.conversations.find((one) => one.rootMessageId === rootMessageId);
      if (existing !== undefined) {
        return existing;
      }
      const one: Conversation = {
        id: randomUUID(),
        kind: 'thread',
        name: parent.name,
        participantIds: [...parent.participantIds],
        rootMessageId,
        parentConversationId: parent.id,
        revision: 1,
        status: 'active',
        sequence: 0,
        readSequence: 0,
        activity: ++state.activitySequence,
      };
      state.conversations.push(one);
      return one;
    }),
  );
}
export function appendMessage(
  state: State,
  conversation: Conversation,
  input: Omit<Message, 'id' | 'sequence' | 'conversationId' | 'createdAt'>,
): Message {
  const one = {
    ...input,
    id: randomUUID(),
    conversationId: conversation.id,
    sequence: ++conversation.sequence,
    createdAt: Date.now(),
  };
  conversation.activity = ++state.activitySequence;
  state.messages.push(one);
  return one;
}
function respondersOf(conversation: Conversation, params: Record<string, unknown>): string[] {
  const ids =
    params.responders === undefined ? [...conversation.participantIds] : strings(params.responders);
  if (!ids.every((id) => conversation.participantIds.includes(id))) {
    fail('INVALID_MEMBERS', '只能选择当前对话的成员。');
  }
  if (conversation.kind === 'direct' && params.confirmTransfer !== true && ids.length > 0) {
    fail('TRANSFER_CONFIRMATION_REQUIRED', '请明确确认本次转交后发送。');
  }
  return ids;
}
function makeTurn(state: State, conversation: Conversation, message: Message, ids: string[]): Turn {
  const turn: Turn = {
    startedAt: Date.now(),
    id: randomUUID(),
    conversationId: conversation.id,
    messageId: message.id,
    status: ids.length === 0 ? 'completed' : 'queued',
    next: 0,
    steps: [],
  };
  turn.steps = ids.map((companionId) => {
    let link = state.links.find(
      (one) => one.conversationId === conversation.id && one.companionId === companionId,
    );
    if (link === undefined) {
      link = { conversationId: conversation.id, companionId, sessionId: randomUUID() };
      state.links.push(link);
    }
    return { companionId, sessionId: link.sessionId, inputId: randomUUID(), status: 'queued' };
  });
  state.turns.push(turn);
  return turn;
}
export async function sendMessage(env: CompanionContext, params: Record<string, unknown>) {
  return env.store.update((state) =>
    request(state, `send:${text(params, 'requestId')}`, params, () => {
      const conversation = editable(state, text(params, 'conversationId'));
      const body = text(params, 'text', 64 * 1024);
      if (
        (Array.isArray(params.attachments) && params.attachments.length > 0) ||
        (Array.isArray(params.attachmentRefs) && params.attachmentRefs.length > 0)
      ) {
        fail('CAPABILITY_UNAVAILABLE', '当前提交端口尚未接入附件输入，请先使用文字消息。');
      }
      const responders = respondersOf(conversation, params);
      const busy = state.turns.some(
        (one) =>
          one.conversationId === conversation.id &&
          ['queued', 'running', 'needs-input', 'needs-attention', 'stopping'].includes(one.status),
      );
      if (busy) {
        fail('CONVERSATION_BUSY', '当前讨论尚未结束，请先等待或停止。');
      }
      const quote =
        params.quoteId === undefined
          ? undefined
          : state.messages.find(
              (one) => one.id === params.quoteId && one.conversationId === conversation.id,
            );
      if (params.quoteId !== undefined && quote === undefined) {
        fail('INVALID_QUOTE', '引用不属于当前对话。');
      }
      checkContext(env.context);
      const message = appendMessage(state, conversation, {
        senderId: env.userId,
        text: body,
        ...(params.sourceRef === undefined ? {} : { sourceRef: text(params, 'sourceRef', 512) }),
        ...(quote === undefined
          ? {}
          : { quote: { id: quote.id, excerpt: quote.text.slice(0, 300) } }),
      });
      const turn = makeTurn(state, conversation, message, responders);
      return { message, turn };
    }),
  );
}
export async function readConversation(env: CompanionContext, id: string, before?: unknown) {
  const state = await env.store.read();
  const conversation = conversationOf(state, id);
  const messages = state.messages.filter(
    (one) => one.conversationId === id && (typeof before !== 'number' || one.sequence < before),
  );
  return {
    ...conversation,
    viewerId: env.userId,
    messages: messages.slice(-100),
    hasMore: messages.length > 100,
    reactions: state.reactions.filter((one) =>
      messages.slice(-100).some((message) => message.id === one.messageId),
    ),
    turns: state.turns.filter((one) => one.conversationId === id).slice(-20),
  };
}
export async function markRead(env: CompanionContext, params: Record<string, unknown>) {
  return env.store.update((state) => {
    const one = conversationOf(state, text(params, 'id'));
    const position = params.sequence;
    if (
      !Number.isSafeInteger(position) ||
      Number(position) < 0 ||
      Number(position) > one.sequence
    ) {
      fail('INVALID_PARAMS', '阅读位置无效，请刷新后重试。');
    }
    if (params.visible === true && params.atEnd === true) {
      one.readSequence = Math.max(one.readSequence, Number(position));
    }
    return { sequence: one.readSequence };
  });
}
export async function react(env: CompanionContext, params: Record<string, unknown>) {
  return env.store.update((state) => {
    const conversation = conversationOf(state, text(params, 'id'));
    const messageId = text(params, 'messageId');
    if (
      !state.messages.some((one) => one.id === messageId && one.conversationId === conversation.id)
    ) {
      fail('NOT_FOUND', '消息不存在，请重新选择。');
    }
    const reaction = text(params, 'reaction', 32);
    state.reactions = state.reactions.filter(
      (one) => one.messageId !== messageId || one.reaction !== reaction,
    );
    if (params.active === true) {
      state.reactions.push({ messageId, reaction });
    }
    return { active: params.active === true };
  });
}
