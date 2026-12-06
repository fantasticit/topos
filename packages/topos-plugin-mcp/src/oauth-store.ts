/**
 * 远程 MCP 服务器的 OAuth 凭据：按用户存在本插件集成目录下的一份文档里，一台服务器一条。
 *
 * 每条记录**绑定服务地址**：读出时地址与当前配置不一致即视为没有——改了地址的服务器拿不到
 * 旧地址换来的令牌，令牌也就不会被发到别的服务那里去。
 *
 * 记录里的状态只有三种：
 *
 *  - `required`：服务声明了 OAuth，而这里还没有可用令牌（连接时撞上了授权要求）。
 *  - `authorized`：令牌可用；过期由传输层在 401 时自动刷新。
 *  - `expired`：令牌刷新失败，已作废，需要重新授权。
 *
 * 本文件不载入 SDK；令牌只进这份文档，不进诊断、不进日志。
 */
import path from 'node:path';

import type {
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from '@modelcontextprotocol/client';
import type { DocStore } from '@topos/core';

import { queueMcpDocUpdate } from './doc-update.js';
import type { McpConfigDoc, McpHttpServerConfig } from './types.js';

const OAUTH_FILE = 'mcp-oauth.json';

export type McpOAuthStoredStatus = 'required' | 'authorized' | 'expired';

export interface McpOAuthRecord {
  /** 令牌所属的服务地址；与当前配置不一致的记录一律不采信。 */
  readonly serverUrl: string;
  readonly status: McpOAuthStoredStatus;
  /** 取得令牌时用的回调地址；刷新时按它声明交互式客户端（端口已不再监听）。 */
  readonly redirectUrl?: string | undefined;
  readonly client?: StoredOAuthClientInformation | undefined;
  readonly tokens?: StoredOAuthTokens | undefined;
  readonly discovery?: OAuthDiscoveryState | undefined;
  readonly updatedAt: string;
}

type OAuthDoc = { readonly version: 1; readonly servers: Record<string, McpOAuthRecord> };

/** 一台服务器的 OAuth 记录落在哪：存储与该用户的集成目录。 */
export interface McpOAuthBinding {
  readonly docs: DocStore;
  readonly root: string;
}

function keyOf(root: string): string {
  return path.join(root, OAUTH_FILE);
}

async function readDoc(binding: McpOAuthBinding): Promise<OAuthDoc> {
  try {
    const raw = await binding.docs.read(keyOf(binding.root));
    const parsed = raw === null ? undefined : (JSON.parse(raw) as Partial<OAuthDoc>);
    if (parsed?.version === 1 && typeof parsed.servers === 'object' && parsed.servers !== null) {
      return { version: 1, servers: { ...parsed.servers } };
    }
  } catch {
    // 记录损坏按没有授权处理：最坏结果是再授权一次。
  }
  return { version: 1, servers: {} };
}

/** 当前地址下这台服务器的记录；地址不一致或没有时为 `undefined`。 */
export async function readMcpOAuthRecord(
  binding: McpOAuthBinding,
  server: Pick<McpHttpServerConfig, 'id' | 'url'>,
): Promise<McpOAuthRecord | undefined> {
  const record = (await readDoc(binding)).servers[server.id];
  return record !== undefined && record.serverUrl === server.url ? record : undefined;
}

/**
 * 改写一台服务器的记录。`change` 拿到的是当前地址下的记录（地址不一致按没有），返回
 * `undefined` 表示删除。
 */
export function updateMcpOAuthRecord(
  binding: McpOAuthBinding,
  server: Pick<McpHttpServerConfig, 'id' | 'url'>,
  change: (current: McpOAuthRecord | undefined) => McpOAuthRecord | undefined,
): Promise<void> {
  return queueMcpDocUpdate(binding.docs, async () => {
    const doc = await readDoc(binding);
    const stored = doc.servers[server.id];
    const next = change(stored?.serverUrl === server.url ? stored : undefined);
    if (next === undefined) {
      if (stored === undefined) {
        return;
      }
      delete doc.servers[server.id];
    } else {
      doc.servers[server.id] = { ...next, serverUrl: server.url, updatedAt: nowIso() };
    }
    await binding.docs.write(keyOf(binding.root), `${JSON.stringify(doc, null, 2)}\n`);
  });
}

/** 服务器被删除：连同令牌一起删掉，不论记录绑定在哪个地址。 */
export function deleteMcpOAuthRecord(binding: McpOAuthBinding, id: string): Promise<void> {
  return queueMcpDocUpdate(binding.docs, async () => {
    const doc = await readDoc(binding);
    if (doc.servers[id] === undefined) {
      return;
    }
    delete doc.servers[id];
    await binding.docs.write(keyOf(binding.root), `${JSON.stringify(doc, null, 2)}\n`);
  });
}

/** 设置页读清单时带回的授权状态：只有状态，不含任何凭据。 */
export async function readMcpOAuthStatuses(
  binding: McpOAuthBinding,
  config: McpConfigDoc,
): Promise<Readonly<Record<string, McpOAuthStoredStatus>>> {
  const { servers } = await readDoc(binding);
  const statuses: Record<string, McpOAuthStoredStatus> = {};
  for (const server of config.servers) {
    const record = servers[server.id];
    if (
      server.transport === 'streamable-http' &&
      record !== undefined &&
      record.serverUrl === server.url
    ) {
      statuses[server.id] = record.status;
    }
  }
  return statuses;
}

function nowIso(): string {
  return new Date().toISOString();
}
