import type { SurfacePlatformRequest } from './surface-bridge.js';

/** 一次最多带的请求条数（授权与撤销同一上限）。 */
const MAX_GRANT_REQUESTS = 8;

function isNonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** 只有 `requests` 一个键，且是 1 到上限条的数组。 */
function requestListOf(input: Readonly<Record<string, unknown>>): readonly unknown[] | null {
  const requests = input.requests;
  const single = Object.keys(input).length === 1;
  const sized =
    Array.isArray(requests) && requests.length > 0 && requests.length <= MAX_GRANT_REQUESTS;
  return single && sized ? (requests as readonly unknown[]) : null;
}

/** 一条撤销只认两个键：哪份请求、哪个程序；多出任何键（例如自带插件身份）都不认。 */
function revokeRowOf(value: unknown): { requestId: string; executableId: string } | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const { requestId, executableId } = row;
  const exact = Object.keys(row).length === 2;
  return exact && isNonEmptyText(requestId) && isNonEmptyText(executableId)
    ? { requestId, executableId }
    : null;
}

/** 撤销调用方插件自己的进程授权：只说哪份请求、哪个程序；插件身份由平台给。 */
export function parseProcessGrantRevoke(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  const requests = capability === 'process-grants.revoke' ? requestListOf(input) : null;
  if (requests === null) {
    return null;
  }
  const parsed: { requestId: string; executableId: string }[] = [];
  for (const value of requests) {
    const row = revokeRowOf(value);
    if (row === null) {
      return null;
    }
    parsed.push(row);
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
  if (!Array.isArray(requests) || requests.length === 0 || requests.length > MAX_GRANT_REQUESTS) {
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
