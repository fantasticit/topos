/**
 * `session.submit` 的 `annotations`：客户端写给各插件的附注（U20），键为插件标识。
 *
 * 宿主**不读内容**，只守形状：普通对象、键是合法插件标识、值是普通对象、至多 8 项、
 * 序列化后至多 16 KiB。守不住就当场拒绝——这一格会原样进内部队列与公开队列快照，
 * 一份畸形或过大的附注会跟着每一次队列广播走。
 */
import { HostError } from './errors.js';

export type SubmitAnnotations = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

const MAX_ENTRIES = 8;
const MAX_BYTES = 16 * 1024;
/** npm 包名（插件标识即包名）：可选作用域、小写、至多 214 个字符。 */
const PLUGIN_ID = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/u;

function invalid(message: string): never {
  throw new HostError('INVALID_PARAMS', message, { rpcCode: -32602 });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

export function submitAnnotationsOf(value: unknown): SubmitAnnotations | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainObject(value)) {
    return invalid('annotations 必须是对象，键为插件标识。');
  }
  const entries = Object.entries(value);
  if (entries.length > MAX_ENTRIES) {
    return invalid(`annotations 至多 ${String(MAX_ENTRIES)} 项。`);
  }
  for (const [pluginId, note] of entries) {
    if (pluginId.length > 214 || !PLUGIN_ID.test(pluginId)) {
      return invalid('annotations 的键必须是插件标识。');
    }
    if (!isPlainObject(note)) {
      return invalid('annotations 的每一项必须是对象。');
    }
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return invalid('annotations 必须能序列化为 JSON。');
  }
  if (Buffer.byteLength(serialized, 'utf8') > MAX_BYTES) {
    return invalid('annotations 序列化后至多 16 KiB。');
  }
  // 按 JSON 归一：函数、undefined 这类序列化不了的值不进内部队列。
  return JSON.parse(serialized) as SubmitAnnotations;
}
