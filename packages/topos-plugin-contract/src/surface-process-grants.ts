import type { SurfacePlatformRequest } from './surface-bridge.js';

/** 撤销调用方插件自己的进程授权：只说哪份请求、哪个程序；插件身份由平台给。 */
export function parseProcessGrantRevoke(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  const requests = input.requests;
  if (
    capability !== 'process-grants.revoke' ||
    Object.keys(input).length !== 1 ||
    !Array.isArray(requests) ||
    requests.length === 0 ||
    requests.length > 8
  ) {
    return null;
  }
  const parsed: { requestId: string; executableId: string }[] = [];
  for (const value of requests) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return null;
    }
    const row = value as Record<string, unknown>;
    const { requestId, executableId } = row;
    if (
      Object.keys(row).length !== 2 ||
      typeof requestId !== 'string' ||
      requestId.trim() === '' ||
      typeof executableId !== 'string' ||
      executableId.trim() === ''
    ) {
      return null;
    }
    parsed.push({ requestId, executableId });
  }
  return { capability: 'process-grants.revoke', input: { requests: parsed } };
}

export function parseProcessGrantRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (
    capability !== 'process-grants.authorize' ||
    Object.keys(input).length !== 1 ||
    !Object.hasOwn(input, 'requests')
  ) {
    return null;
  }
  const requests = input.requests;
  if (!Array.isArray(requests) || requests.length === 0 || requests.length > 8) {
    return null;
  }
  const parsed: { requestId: string; executableId: string; command: string }[] = [];
  for (const value of requests) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return null;
    }
    const row = value as Record<string, unknown>;
    if (
      Object.keys(row).length !== 3 ||
      !['requestId', 'executableId', 'command'].every((key) => Object.hasOwn(row, key))
    ) {
      return null;
    }
    const { requestId, executableId, command } = row;
    if (
      typeof requestId !== 'string' ||
      requestId.trim() === '' ||
      typeof executableId !== 'string' ||
      executableId.trim() === '' ||
      typeof command !== 'string' ||
      command.trim() === '' ||
      command.length > 1024
    ) {
      return null;
    }
    parsed.push({ requestId, executableId, command });
  }
  return { capability, input: { requests: parsed } };
}
