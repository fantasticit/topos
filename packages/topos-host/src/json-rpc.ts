import { HostError } from './errors.js';
import type { JsonRpcFailure, JsonRpcRequest, JsonRpcResponse } from './types.js';

export function parseJsonRpc(raw: unknown): JsonRpcRequest {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new HostError('INVALID_RPC', 'JSON-RPC 请求必须是对象。', { rpcCode: -32600 });
  }
  const body = raw as Record<string, unknown>;
  if (body.jsonrpc !== '2.0' || (typeof body.id !== 'string' && typeof body.id !== 'number')) {
    throw new HostError('INVALID_RPC', 'JSON-RPC 版本或 id 非法。', { rpcCode: -32600 });
  }
  if (typeof body.method !== 'string' || body.method.trim() === '') {
    throw new HostError('INVALID_RPC', 'JSON-RPC 方法名非法。', { rpcCode: -32600 });
  }
  return {
    jsonrpc: '2.0',
    id: body.id,
    method: body.method,
    ...(body.params === undefined ? {} : { params: body.params }),
  };
}

export function rpcSuccess(id: string | number, result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result };
}

export function rpcFailure(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcFailure {
  return {
    jsonrpc: '2.0',
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

export function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HostError('INVALID_PARAMS', `${what} 必须是对象。`, { rpcCode: -32602 });
  }
  return value as Record<string, unknown>;
}

export function requiredString(params: Record<string, unknown>, field: string): string {
  const value = params[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HostError('INVALID_PARAMS', `${field} 必须是非空字符串。`, { rpcCode: -32602 });
  }
  return value;
}

/**
 * 必须给，但**空串是合法的**。
 *
 * `requiredString` 把空串当非法是对的，且不能改：工作区标识、产物标识、插件标识空了
 * 都没有意义，那一层的空串是调用方出了错。但有的字段恰恰相反——称呼那一项的空串是
 * **一个答案**（"不用称呼我"），拒掉它等于让用户没法表这个态。
 *
 * 这个口子是踩出来的：引导页的「先跳过」与设置里的「把名字删掉」发的都是空串，
 * 而它们在真宿主上百分之百失败，用户看到的是一条错误横幅加原地不动的引导页。
 * 三层用例都没拦住——两层走假宿主（不校验参数），第三层只测了非空的那一路。
 */
export function requiredText(params: Record<string, unknown>, field: string): string {
  const value = params[field];
  if (typeof value !== 'string') {
    throw new HostError('INVALID_PARAMS', `${field} 必须是字符串。`, { rpcCode: -32602 });
  }
  return value;
}

/**
 * 一档开关。**只收真正的布尔**，`'false'` / `0` 一律拒。
 *
 * 宽松收下的形态很具体：客户端漏了个引号，`'false'` 被真值化成"开"，于是用户点了
 * "关"、开关弹回去，而没有任何一处说得出为什么。开关这类字段的错值必须响。
 */
export function requiredBoolean(params: Record<string, unknown>, field: string): boolean {
  const value = params[field];
  if (typeof value !== 'boolean') {
    throw new HostError('INVALID_PARAMS', `${field} 必须是布尔。`, { rpcCode: -32602 });
  }
  return value;
}

export function optionalString(params: Record<string, unknown>, field: string): string | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HostError('INVALID_PARAMS', `${field} 必须是非空字符串。`, { rpcCode: -32602 });
  }
  return value;
}

export function optionalStringArray(
  params: Record<string, unknown>,
  key: string,
): readonly string[] | undefined {
  const value = params[key];
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new HostError('INVALID_PARAMS', `${key} 必须是字符串数组。`, { rpcCode: -32602 });
  }
  return value;
}

/**
 * 一个可选的**正整数**参数（份数、上限这一类）。
 *
 * **不收 0 与负数，也不收小数**：这几个值一律表达"要多少条"，而 `limit: 0` 与
 * `limit: -1` 在检索层被 `Math.max(0, limit)` 悄悄塌成"一条都不要"——调用方拼错一个
 * 参数，用户得到的是一页空白，且没有任何一处报错。
 */
export function optionalCount(params: Record<string, unknown>, field: string): number | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new HostError('INVALID_PARAMS', `${field} 必须是正整数。`, { rpcCode: -32602 });
  }
  return value;
}
