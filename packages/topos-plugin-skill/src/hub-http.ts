import { ControlError } from '@topos/core/plugin-control';
import type { PluginNetworkRequest, PluginControlContext } from '@topos/plugin-node-api';
import type { HubFailure, HubSource } from './hub-types.js';

export function hubFailure(error: unknown): HubFailure {
  const row = error as {
    code?: unknown;
    message?: unknown;
    host?: unknown;
    retryAfter?: unknown;
  } | null;
  return {
    code: typeof row?.code === 'string' ? row.code : 'HUB_UNAVAILABLE',
    message:
      typeof row?.message === 'string' ? row.message : '技能来源暂时不可用。请检查连接并重试。',
    ...(typeof row?.host === 'string' ? { host: row.host } : {}),
    ...(typeof row?.retryAfter === 'string' ? { retryAfter: row.retryAfter } : {}),
  };
}
export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ControlError(
      'HUB_RESPONSE_INVALID',
      '技能来源返回的数据格式无效。请检查协议类型或稍后重试。',
    );
  }
  return value as Record<string, unknown>;
}
export function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
export function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new ControlError(
      'HUB_RESPONSE_INVALID',
      '技能来源未返回有效清单。请检查协议类型并重试。',
    );
  }
  return value;
}
export function hubHttp(context: PluginControlContext, source: HubSource) {
  const request = async (
    pathname: string,
    query: Readonly<Record<string, string | undefined>> = {},
    maximum = 2 * 1024 * 1024,
  ) => {
    if (context.network === undefined) {
      throw new ControlError(
        'NETWORK_UNAVAILABLE',
        '当前宿主未提供网络访问能力。请更新应用后重试。',
      );
    }
    const url = new URL(`${source.baseUrl.replace(/\/+$/u, '')}${pathname}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') {
        url.searchParams.set(key, value);
      }
    }
    if (source.hasToken && !context.secrets) {
      throw new ControlError(
        'SECRETS_UNAVAILABLE',
        '来源凭证存储不可用。请解锁系统凭证存储或清除来源凭证后重试。',
      );
    }
    const token = source.hasToken ? await context.secrets?.get(`hub:${source.id}`) : undefined;
    if (source.hasToken && !token) {
      throw new ControlError(
        'HUB_AUTH_REQUIRED',
        '来源凭证已不存在。请在管理来源中重新保存凭证，或清除凭证配置后以匿名方式重试。',
      );
    }
    const response = await fetchHub(context, {
      url: url.href,
      maxBytes: maximum,
      timeoutMs: 20_000,
      signal: context.signal,
      headers: {
        accept: maximum > 2 * 1024 * 1024 ? 'application/zip' : 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    if (response.status >= 200 && response.status < 300) {
      return response.bytes;
    }
    const reasons: Record<number, [string, string]> = {
      401: ['HUB_AUTH_REQUIRED', '来源需要有效凭证。请在管理来源中检查凭证后重试。'],
      403: ['HUB_FORBIDDEN', '来源拒绝访问该资源。请确认访问权限后重试。'],
      404: ['HUB_NOT_FOUND', '技能或版本不存在。请刷新来源后重新选择。'],
      429: ['HUB_RATE_LIMITED', '来源请求频率已达上限。请按提示稍后重试。'],
    };
    const [code, message] = reasons[
      response.status === 403 && response.headers['retry-after'] ? 429 : response.status
    ] ?? ['HUB_UNAVAILABLE', '技能来源服务暂时不可用。请稍后重试。'];
    throw Object.assign(new ControlError(code, message), {
      retryAfter: response.headers['retry-after'],
    });
  };
  return {
    bytes: request,
    async json(pathname: string, query?: Readonly<Record<string, string | undefined>>) {
      try {
        return record(JSON.parse(new TextDecoder().decode(await request(pathname, query))));
      } catch (error) {
        if (error instanceof SyntaxError) {
          throw new ControlError(
            'HUB_RESPONSE_INVALID',
            '来源响应不是有效 JSON。请检查来源地址和协议后重试。',
          );
        }
        throw error;
      }
    },
  };
}

async function fetchHub(context: PluginControlContext, request: PluginNetworkRequest) {
  try {
    return await context.network!.fetch(request);
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === 'NETWORK_REDIRECT_BLOCKED' && !context.signal?.aborted) {
      throw new ControlError(
        code,
        '下载地址不在允许范围内。请联系来源维护者确认下载地址，或使用其他可信来源。',
      );
    }
    if (
      context.signal?.aborted ||
      [
        'NETWORK_AUTHORIZATION_REQUIRED',
        'NETWORK_UNDECLARED',
        'NETWORK_GRANT_UNAVAILABLE',
      ].includes(code ?? '')
    ) {
      throw error;
    }
    throw new ControlError(
      'HUB_UNREACHABLE',
      '来源不可达。请检查网络连接与来源地址，刷新目录后重试。',
    );
  }
}
