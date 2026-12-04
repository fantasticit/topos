import { exactKeys, nonEmptyText, smallJsonObjectOf } from './surface-parse-utils.js';
import { parseComposerInputTicket } from './composer-input.js';
import type { SurfacePlatformRequest } from './surface-bridge.js';

/**
 * 输入框扩展那一组请求（`composer.*`，除 `insertText`）。附注是序列化后不超过上限的纯 JSON
 * 对象；循环引用、超限或不是对象一律不认。
 */
export function parseComposerRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'composer.captureInput') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability === 'composer.presentInput') {
    return exactKeys(input, ['active']) && typeof input.active === 'boolean'
      ? { capability, input: { active: input.active } }
      : null;
  }
  if (capability === 'composer.applyInput' || capability === 'composer.submitInput') {
    return parseInputCommit(capability, input);
  }
  if (capability === 'composer.draft' || capability === 'composer.openModelMenu') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability === 'composer.holdSend') {
    return exactKeys(input, ['held']) && typeof input.held === 'boolean'
      ? { capability, input: { held: input.held } }
      : null;
  }
  if (capability !== 'composer.annotate' || !exactKeys(input, ['value'])) {
    return null;
  }
  if (input.value === null) {
    return { capability, input: { value: null } };
  }
  const value = smallJsonObjectOf(input.value);
  return value === null ? null : { capability, input: { value } };
}

function parseInputCommit(
  capability: 'composer.applyInput' | 'composer.submitInput',
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  const ticket = parseComposerInputTicket(input.ticket);
  return exactKeys(input, ['ticket', 'text']) &&
    ticket !== null &&
    nonEmptyText(input.text) &&
    input.text.length <= 32000
    ? { capability, input: { ticket, text: input.text } }
    : null;
}
