import { createHash } from 'node:crypto';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { ControlError } from '@topos/core/plugin-control';
import type { Companion, Conversation, State } from './types.js';

export function fail(code: string, message: string): never {
  throw new ControlError(code, message);
}
export function text(params: Record<string, unknown>, key: string, limit = 200): string {
  const value = params[key];
  if (typeof value !== 'string' || value.trim() === '' || value.length > limit) {
    return fail('INVALID_PARAMS', '输入内容无效，请核对后重试。');
  }
  return value.trim();
}
export function strings(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((one) => typeof one === 'string')) {
    return fail('INVALID_PARAMS', '成员选择无效，请重新选择。');
  }
  if (new Set(value).size !== value.length || value.length > 6) {
    return fail('INVALID_PARAMS', '成员不能重复，且最多选择六位。');
  }
  return value as string[];
}
export function companionOf(state: State, id: string): Companion {
  return (
    state.companions.find((one) => one.id === id && one.status !== 'deleted') ??
    fail('NOT_FOUND', '伙伴不存在，请刷新列表后重试。')
  );
}
export function conversationOf(state: State, id: string): Conversation {
  return (
    state.conversations.find((one) => one.id === id) ??
    fail('NOT_FOUND', '对话不存在，请刷新列表后重试。')
  );
}
export function active(one: Companion): void {
  if (one.status !== 'active') {
    fail('COMPANION_INACTIVE', '伙伴已暂停或归档，请先恢复伙伴。');
  }
}
export function editable(state: State, id: string): Conversation {
  const conversation = conversationOf(state, id);
  if (conversation.status !== 'active') {
    fail('CONVERSATION_ARCHIVED', '对话已归档，请查看保留记录。');
  }
  conversation.participantIds.forEach((one) => active(companionOf(state, one)));
  return conversation;
}
export function revision(actual: number, expected: unknown): void {
  if (actual !== expected) {
    fail('REVISION_CONFLICT', '记录已更新，请重新读取后确认。');
  }
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, one]) => [key, canonical(one)]),
    );
  }
  return value;
}
export function digest(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}
export function request<T>(state: State, key: string, payload: unknown, change: () => T): T {
  const hash = digest(payload);
  const saved = state.requests[key];
  if (saved !== undefined) {
    if (saved.digest !== hash) {
      fail('REQUEST_CONFLICT', '此请求的内容已改变，请重新确认后提交。');
    }
    return structuredClone(saved.result) as T;
  }
  const result = change();
  state.requests[key] = { digest: hash, result: structuredClone(result) };
  return result;
}
export function checkContext(context: Pick<PluginControlContext, 'signal' | 'userScope'>): void {
  context.signal?.throwIfAborted();
  context.userScope?.assertActive();
}
