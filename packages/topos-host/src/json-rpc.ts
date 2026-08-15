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
