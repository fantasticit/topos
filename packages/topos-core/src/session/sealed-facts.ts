/**
 * 扩展事件上两格**封存事实**的写入期校验（U11 作证、G5 计量）。
 *
 * 这两格不进模型、也不进转录，却会被平台据以算账：作证决定一条派生会话的用量归不归本会话
 * 这一段运行，计量决定资料页上的次数。所以它们与内联封存的模型 / 展示判定同一条纪律——
 * **写进日志之前就得是合规的**，不合规整批拒写，不留一条要读者去猜的记录。
 *
 * 作证只许指向**由本会话派生**的会话：插件拿到的是父会话里的一支写口，借它为别的会话作证
 * 等于把另一条会话的用量挪进本会话。
 */
import { parseDerivedSessionId } from '../protocol/derived-session.js';

import type { SessionEvent, SessionId } from './types.js';

/** 计量键的文法。与 contract `declares.metrics[].key` 同一份（验收包逐字比对）。 */
export const EXTENSION_METRIC_KEY_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** 计量标签的上限。 */
export const EXTENSION_METRIC_LABEL_LIMIT = 120;

function metricValid(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const raw = value as Readonly<Record<string, unknown>>;
  const label = raw.label;
  return (
    Object.keys(raw).every((key) => key === 'key' || key === 'label') &&
    typeof raw.key === 'string' &&
    EXTENSION_METRIC_KEY_PATTERN.test(raw.key) &&
    (label === undefined ||
      (typeof label === 'string' &&
        label.trim() !== '' &&
        label.length <= EXTENSION_METRIC_LABEL_LIMIT))
  );
}

/** 一条事件的封存事实不合规时给出原因；合规（或根本没有这两格）回 `undefined`。 */
export function sealedFactProblemOf(event: SessionEvent, sessionId: SessionId): string | undefined {
  if (event.type !== 'extension') {
    return undefined;
  }
  if (Object.hasOwn(event, 'derivedSessionId')) {
    const identity =
      typeof event.derivedSessionId === 'string'
        ? parseDerivedSessionId(event.derivedSessionId)
        : undefined;
    if (identity === undefined || identity.parentId !== sessionId) {
      return `扩展事件 ${event.extType} 的作证不是由本会话派生的会话。`;
    }
  }
  if (Object.hasOwn(event, 'metric') && !metricValid(event.metric)) {
    return `扩展事件 ${event.extType} 的计量格式无效。`;
  }
  return undefined;
}
