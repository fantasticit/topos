/**
 * 交给官方 SDK 的两种 `OAuthClientProvider`：PKCE、发现、动态注册、换令牌与刷新全由 SDK 的
 * `auth()` 完成，这里只管凭据存在哪、什么时候作废。
 *
 *  - **连接用**（运行与连接测试）：读存好的令牌；401 时由传输层调 `auth()` 自动刷新。刷新
 *    失败或根本没有令牌时，SDK 会走到「跳转授权」——连接路径上不能弹浏览器，于是在这里把
 *    记录标成需要授权（原先有令牌的标成已过期）并抛出 `McpOAuthRequiredError`。
 *  - **授权用**（`mcp.oauth-authorize`）：一次授权一个实例，注册信息、PKCE 校验串与发现结果
 *    都只放在内存里，换到令牌那一刻才连同令牌一起落盘；放弃的授权不留下任何东西。
 *
 * 本文件只引 SDK 的类型，不载入 SDK。
 */
import type {
  OAuthClientMetadata,
  OAuthClientProvider,
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from '@modelcontextprotocol/client';

import {
  readMcpOAuthRecord,
  updateMcpOAuthRecord,
  type McpOAuthBinding,
  type McpOAuthRecord,
} from './oauth-store.js';
import type { McpHttpServerConfig } from './types.js';

/** 已批准文案：T174「需要授权」、T179「授权已过期，请重新授权。」。 */
const REQUIRED_MESSAGE = '需要授权';
const EXPIRED_MESSAGE = '授权已过期，请重新授权。';

/** 连接时撞上授权要求：服务声明了 OAuth 而这里没有可用令牌。 */
export class McpOAuthRequiredError extends Error {
  public readonly code = 'MCP_OAUTH_REQUIRED';

  public constructor(public readonly expired: boolean) {
    super(expired ? EXPIRED_MESSAGE : REQUIRED_MESSAGE);
    this.name = 'McpOAuthRequiredError';
  }
}

/** 还没授权过的服务器在连接路径上声明的回调地址：只为让 SDK 按交互式客户端走刷新分支。 */
const PLACEHOLDER_REDIRECT = 'http://127.0.0.1/callback';

type OAuthServer = Pick<McpHttpServerConfig, 'id' | 'url'>;

function clientMetadataOf(redirectUrl: string): OAuthClientMetadata {
  return {
    client_name: 'Topos',
    redirect_uris: [redirectUrl],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };
}

function declaresOAuth(state: OAuthDiscoveryState | undefined): boolean {
  return state?.resourceMetadata !== undefined || state?.authorizationServerMetadata !== undefined;
}

/**
 * 连接路径上的提供方。返回 `undefined` 表示这台服务器不接 OAuth（已配置了固定凭据）。
 */
export async function createStoredMcpOAuthProvider(
  binding: McpOAuthBinding,
  server: McpHttpServerConfig,
): Promise<OAuthClientProvider | undefined> {
  if (server.bearer !== undefined || hasAuthorizationHeader(server)) {
    return undefined;
  }
  let record = await readMcpOAuthRecord(binding, server);
  let discovery = record?.discovery;
  let hadTokens = record?.tokens !== undefined || record?.status === 'expired';
  const persist = (change: (current: McpOAuthRecord) => McpOAuthRecord) =>
    updateMcpOAuthRecord(binding, server, (current) => {
      record = change(current ?? baseRecord(server, record));
      return record;
    });
  return {
    get redirectUrl() {
      return record?.redirectUrl ?? PLACEHOLDER_REDIRECT;
    },
    get clientMetadata() {
      return clientMetadataOf(record?.redirectUrl ?? PLACEHOLDER_REDIRECT);
    },
    clientInformation() {
      if (record?.client !== undefined) {
        return record.client;
      }
      if (!declaresOAuth(discovery)) {
        // 401 却没有声明 OAuth：不替它动态注册，按普通的未授权失败。
        throw new Error('Unauthorized');
      }
      // 连接路径不做动态注册：没有注册信息就是还没授权过。
      return persist((current) => ({ ...current, status: 'required', tokens: undefined })).then(
        () => {
          throw new McpOAuthRequiredError(false);
        },
      );
    },
    saveClientInformation: (client: StoredOAuthClientInformation) =>
      persist((current) => ({ ...current, client })),
    tokens: () => record?.tokens,
    saveTokens: (tokens: StoredOAuthTokens) => {
      hadTokens = true;
      return persist((current) => ({ ...current, tokens, status: 'authorized' }));
    },
    discoveryState: () => discovery,
    saveDiscoveryState: async (state: OAuthDiscoveryState) => {
      discovery = state;
      if (record !== undefined) {
        await persist((current) => ({ ...current, discovery: state }));
      }
    },
    saveCodeVerifier: () => undefined,
    codeVerifier: () => {
      throw new McpOAuthRequiredError(hadTokens);
    },
    redirectToAuthorization: async () => {
      const expired = hadTokens;
      await persist((current) => ({
        ...current,
        status: expired ? 'expired' : 'required',
        tokens: undefined,
      }));
      throw new McpOAuthRequiredError(expired);
    },
    invalidateCredentials: async (scope) => {
      if (scope === 'discovery') {
        discovery = undefined;
      }
      await persist((current) => invalidated(current, scope));
    },
  };
}

function invalidated(
  record: McpOAuthRecord,
  scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery',
): McpOAuthRecord {
  switch (scope) {
    case 'all':
      return { ...record, client: undefined, tokens: undefined, discovery: undefined };
    case 'client':
      return { ...record, client: undefined };
    case 'tokens':
      return { ...record, tokens: undefined };
    case 'discovery':
      return { ...record, discovery: undefined };
    default:
      return record;
  }
}

function baseRecord(server: OAuthServer, prior: McpOAuthRecord | undefined): McpOAuthRecord {
  return prior ?? { serverUrl: server.url, status: 'required', updatedAt: '' };
}

function hasAuthorizationHeader(server: McpHttpServerConfig): boolean {
  return Object.keys(server.headers ?? {}).some((name) => name.toLowerCase() === 'authorization');
}

export interface InteractiveMcpOAuthOptions {
  readonly redirectUrl: string;
  readonly state: string;
  readonly onAuthorizationUrl: (url: URL) => void;
}

/** 一次浏览器授权用的提供方；令牌只在换到时连同注册信息一起落盘。 */
export function createInteractiveMcpOAuthProvider(
  binding: McpOAuthBinding,
  server: McpHttpServerConfig,
  options: InteractiveMcpOAuthOptions,
): OAuthClientProvider {
  let client: StoredOAuthClientInformation | undefined;
  let discovery: OAuthDiscoveryState | undefined;
  let verifier: string | undefined;
  return {
    redirectUrl: options.redirectUrl,
    clientMetadata: clientMetadataOf(options.redirectUrl),
    state: () => options.state,
    clientInformation: () => client,
    saveClientInformation: (next) => {
      client = next;
    },
    // 授权总是走浏览器：不拿旧令牌去刷新，免得用户点了「授权」却什么也没发生。
    tokens: () => undefined,
    saveTokens: (tokens) =>
      updateMcpOAuthRecord(binding, server, () => ({
        serverUrl: server.url,
        status: 'authorized',
        redirectUrl: options.redirectUrl,
        client,
        tokens,
        discovery,
        updatedAt: '',
      })),
    discoveryState: () => discovery,
    saveDiscoveryState: (state) => {
      discovery = state;
    },
    saveCodeVerifier: (next) => {
      verifier = next;
    },
    codeVerifier: () => {
      if (verifier === undefined) {
        throw new Error('授权校验串缺失。');
      }
      return verifier;
    },
    redirectToAuthorization: (url) => options.onAuthorizationUrl(url),
    invalidateCredentials: (scope) => {
      if (scope === 'all' || scope === 'client') {
        client = undefined;
      }
      if (scope === 'all' || scope === 'discovery') {
        discovery = undefined;
      }
    },
  };
}
