/**
 * 一台远程 MCP 服务器的浏览器授权：起本机回调 → SDK `auth()` 给出授权地址 → 等回调 →
 * SDK 用授权码换令牌并落盘。每台服务器同一时刻至多一次授权，结局只有四种：
 *
 *  - 收到合格回调并换到令牌：已授权（记录落盘，内存里的这次授权结束）。
 *  - 服务拒绝或换令牌失败：失败，带回服务原文，直到下一次授权、取消或撤销。
 *  - 用户取消、超过等待时限（5 分钟）：回到需要授权。
 *  - 同一台服务器又发起了一次授权：前一次按取消处理。
 *
 * SDK 只在真正发起授权时才载入。
 */
import { randomBytes } from 'node:crypto';

import type { OAuthClientProvider } from '@modelcontextprotocol/client';

import {
  startMcpOAuthCallbackServer,
  type McpOAuthCallbackResult,
  type McpOAuthCallbackServer,
} from './oauth-callback.js';
import { createInteractiveMcpOAuthProvider } from './oauth-provider.js';
import {
  readMcpOAuthRecord,
  updateMcpOAuthRecord,
  type McpOAuthBinding,
  type McpOAuthStoredStatus,
} from './oauth-store.js';
import { boundedMcpFetch } from './sdk-client.js';
import type { McpHttpServerConfig } from './types.js';

export const MCP_OAUTH_TIMEOUT_MS = 5 * 60_000;
const MAX_DETAIL_LENGTH = 500;

export type McpOAuthPhase = 'none' | McpOAuthStoredStatus | 'waiting' | 'failed';

export interface McpOAuthView {
  readonly phase: McpOAuthPhase;
  /** 等待中：交给系统浏览器打开的授权地址。 */
  readonly url?: string | undefined;
  /** 失败：服务原文（不翻译），界面按「{服务名} 返回：」标出处。 */
  readonly detail?: string | undefined;
}

interface Flow {
  readonly view: McpOAuthView;
  readonly abort: AbortController;
  /** 等待中的那一次才有：取消时要立刻关掉回调端口，不等后台收尾。 */
  readonly callback?: McpOAuthCallbackServer | undefined;
}

/** 已开始等待回调的一次授权：换令牌时要用同一个提供方（PKCE 校验串与注册信息在里面）。 */
interface PendingAuthorization {
  readonly server: McpHttpServerConfig;
  readonly flow: Flow;
  readonly callback: McpOAuthCallbackServer;
  readonly provider: OAuthClientProvider;
  readonly serverUrl: URL;
  readonly fetchFn: typeof fetch;
}

export class McpOAuthFlows {
  private readonly flows = new Map<string, Flow>();

  public constructor(
    private readonly binding: McpOAuthBinding,
    private readonly timeoutMs = MCP_OAUTH_TIMEOUT_MS,
  ) {}

  public async status(server: McpHttpServerConfig): Promise<McpOAuthView> {
    return this.flows.get(server.id)?.view ?? this.stored(server);
  }

  public async authorize(server: McpHttpServerConfig): Promise<McpOAuthView> {
    await this.stop(server);
    const [{ auth }, { checkedHttpUrl }] = await Promise.all([
      import('@modelcontextprotocol/client'),
      import('./sdk-connection.js'),
    ]);
    const serverUrl = checkedHttpUrl(server.url, server.allowInsecureHttp === true);
    const fetchFn = boundedMcpFetch(serverUrl.origin, false);
    const state = randomBytes(32).toString('base64url');
    const callback = await startMcpOAuthCallbackServer(state);
    const abort = new AbortController();
    let authorizationUrl: URL | undefined;
    const provider = createInteractiveMcpOAuthProvider(this.binding, server, {
      redirectUrl: callback.redirectUrl,
      state,
      onAuthorizationUrl: (url) => {
        authorizationUrl = url;
      },
    });
    try {
      await auth(provider, { serverUrl, fetchFn });
    } catch (error) {
      await callback.close();
      await this.markRequired(server);
      const flow = failed(abort, error);
      this.flows.set(server.id, flow);
      return flow.view;
    }
    if (authorizationUrl === undefined) {
      await callback.close();
      return this.stored(server);
    }
    const flow: Flow = {
      view: { phase: 'waiting', url: authorizationUrl.href },
      abort,
      callback,
    };
    this.flows.set(server.id, flow);
    void this.complete({ server, flow, callback, provider, serverUrl, fetchFn });
    return flow.view;
  }

  public async cancel(server: McpHttpServerConfig): Promise<McpOAuthView> {
    if (await this.stop(server)) {
      await this.markRequired(server);
    }
    return this.stored(server);
  }

  /** 撤销：删掉令牌与注册信息，回到需要授权。 */
  public async revoke(server: McpHttpServerConfig): Promise<McpOAuthView> {
    await this.stop(server);
    await updateMcpOAuthRecord(this.binding, server, () => ({
      serverUrl: server.url,
      status: 'required',
      updatedAt: '',
    }));
    return this.stored(server);
  }

  private async complete(pending: PendingAuthorization): Promise<void> {
    const { server, flow, callback } = pending;
    try {
      const result = await waitForCallback(callback.result, flow.abort.signal, this.timeoutMs);
      if (result === undefined) {
        await this.markRequired(server);
        this.settle(server, flow, undefined);
        return;
      }
      if (result.kind === 'denied') {
        await this.markRequired(server);
        this.settle(server, flow, failed(flow.abort, result.description ?? result.error));
        return;
      }
      const { auth } = await import('@modelcontextprotocol/client');
      await auth(pending.provider, {
        serverUrl: pending.serverUrl,
        fetchFn: pending.fetchFn,
        authorizationCode: result.code,
        ...(result.iss === undefined ? {} : { iss: result.iss }),
      });
      this.settle(server, flow, undefined);
    } catch (error) {
      await this.markRequired(server).catch(() => undefined);
      this.settle(server, flow, failed(flow.abort, error));
    } finally {
      await callback.close();
    }
  }

  /** 结束这台服务器当前的授权（若有）：先关回调端口再返回，之后送来的回调连不上。 */
  private async stop(server: McpHttpServerConfig): Promise<boolean> {
    const flow = this.flows.get(server.id);
    this.flows.delete(server.id);
    flow?.abort.abort();
    await flow?.callback?.close();
    return flow !== undefined;
  }

  private async stored(server: McpHttpServerConfig): Promise<McpOAuthView> {
    return { phase: (await readMcpOAuthRecord(this.binding, server))?.status ?? 'none' };
  }

  /** 用户放弃或失败：服务已声明 OAuth，没有记录时记成需要授权；已有的记录不动。 */
  private markRequired(server: McpHttpServerConfig): Promise<void> {
    return updateMcpOAuthRecord(
      this.binding,
      server,
      (current) => current ?? { serverUrl: server.url, status: 'required', updatedAt: '' },
    );
  }

  /** 只有这次授权仍是这台服务器当前的那一次时才改状态：被取消或被新授权替下的不再作数。 */
  private settle(server: McpHttpServerConfig, flow: Flow, next: Flow | undefined): void {
    if (this.flows.get(server.id) !== flow) {
      return;
    }
    if (next === undefined) {
      this.flows.delete(server.id);
    } else {
      this.flows.set(server.id, next);
    }
  }
}

function failed(abort: AbortController, error: unknown): Flow {
  return { view: { phase: 'failed', detail: detailOf(error) }, abort };
}

/** 等回调；超时或被取消时为 `undefined`。 */
function waitForCallback(
  result: Promise<McpOAuthCallbackResult>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<McpOAuthCallbackResult | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(undefined), timeoutMs);
    const onAbort = () => finish(undefined);
    function finish(value: McpOAuthCallbackResult | undefined) {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve(value);
    }
    if (signal.aborted) {
      finish(undefined);
      return;
    }
    signal.addEventListener('abort', onAbort);
    void result.then(finish);
  });
}

function detailOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.length > MAX_DETAIL_LENGTH ? `${text.slice(0, MAX_DETAIL_LENGTH)}…` : text;
}
