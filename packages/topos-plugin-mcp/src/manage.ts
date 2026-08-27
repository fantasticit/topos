import type { DocStore, SystemConfig } from '@topos/core';
import { readSystemConfig, writeSystemConfig } from '@topos/core';

import { mcpConfigOf } from './config.js';
import { stableJson } from './result.js';
import {
  MCP_CONFIG_KEY,
  type McpConfigDoc,
  type McpHttpServerConfig,
  type McpHttpServerDraft,
  type McpSecretValue,
  type McpServerConfig,
  type McpServerDraft,
  type McpStdioServerConfig,
  type McpStdioServerDraft,
  type McpToolApproval,
  type SecretPatch,
} from './types.js';

export function upsertMcpServer(config: McpConfigDoc, draft: McpServerDraft): McpConfigDoc {
  const existing = config.servers.find((server) => server.id === draft.id);
  const candidate = materializeServer(draft, existing);
  const changed =
    existing !== undefined && connectionFingerprint(existing) !== connectionFingerprint(candidate);
  const server = {
    ...candidate,
    enabled:
      existing === undefined || changed
        ? false
        : enabledAfterApprovalChange(existing, candidate.toolApproval),
  };
  const servers =
    existing === undefined
      ? [...config.servers, server]
      : config.servers.map((item) => (item.id === draft.id ? server : item));
  return validate({ version: 1, servers });
}

export function removeMcpServer(config: McpConfigDoc, id: string): McpConfigDoc {
  if (!config.servers.some((server) => server.id === id)) {
    throw new Error(`没有 id 为 ${id} 的 MCP 服务器。`);
  }
  return { version: 1, servers: config.servers.filter((server) => server.id !== id) };
}

export function setMcpServerEnabled(
  config: McpConfigDoc,
  id: string,
  enabled: boolean,
): McpConfigDoc {
  let found = false;
  const servers = config.servers.map((server) => {
    if (server.id !== id) {
      return server;
    }
    found = true;
    return { ...server, enabled };
  });
  if (!found) {
    throw new Error(`没有 id 为 ${id} 的 MCP 服务器。`);
  }
  return { version: 1, servers };
}

export function setMcpServerApproval(
  config: McpConfigDoc,
  id: string,
  approval: McpToolApproval,
): McpConfigDoc {
  let found = false;
  const servers = config.servers.map((server) => {
    if (server.id !== id) {
      return server;
    }
    found = true;
    return {
      ...server,
      enabled: enabledAfterApprovalChange(server, approval),
      toolApproval: approval,
    };
  });
  if (!found) {
    throw new Error(`没有 id 为 ${id} 的 MCP 服务器。`);
  }
  return { version: 1, servers };
}

export async function readMcpConfig(docs: DocStore): Promise<McpConfigDoc> {
  const system = await readSystemConfig(docs);
  return mcpConfigOf(system.extensions ?? {});
}

export async function updateMcpConfig(
  docs: DocStore,
  update: (current: McpConfigDoc) => McpConfigDoc,
): Promise<McpConfigDoc> {
  return queueFor(docs)(async () => {
    const system = await readSystemConfig(docs);
    const next = update(mcpConfigOf(system.extensions ?? {}));
    await writeSystemConfig(docs, withMcpConfig(system, next));
    return next;
  });
}

type ConfigQueue = <T>(task: () => Promise<T>) => Promise<T>;

/*
 * Host 会并发派发控制消息；队列若挂在某次 RPC 上，两次调用仍会各自读到旧配置。
 * 同一 DocStore 实例共享队列，既保留不同用户存储之间的并发，也让失败不连坐后续更新。
 * 跨进程写入继续遵守 DocStore 已声明的单写者部署约束。
 */
const configQueues = new WeakMap<DocStore, ConfigQueue>();

function queueFor(docs: DocStore): ConfigQueue {
  const existing = configQueues.get(docs);
  if (existing !== undefined) {
    return existing;
  }
  let tail: Promise<unknown> = Promise.resolve();
  const queue: ConfigQueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = tail.then(task, task);
    tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
  configQueues.set(docs, queue);
  return queue;
}

function withMcpConfig(system: SystemConfig, mcp: McpConfigDoc): SystemConfig {
  return {
    ...system,
    extensions: { ...(system.extensions ?? {}), [MCP_CONFIG_KEY]: mcp },
  };
}

function materializeServer(
  draft: McpServerDraft,
  existing: McpServerConfig | undefined,
): McpServerConfig {
  if (draft.transport === 'stdio') {
    return materializeStdio(draft, existing?.transport === 'stdio' ? existing : undefined);
  }
  return materializeHttp(draft, existing?.transport === 'streamable-http' ? existing : undefined);
}

function commonOf(draft: McpServerDraft) {
  return {
    id: draft.id,
    name: draft.name,
    enabled: false,
    toolApproval: draft.toolApproval,
    ...(draft.connectTimeoutMs === undefined ? {} : { connectTimeoutMs: draft.connectTimeoutMs }),
    ...(draft.callTimeoutMs === undefined ? {} : { callTimeoutMs: draft.callTimeoutMs }),
  };
}

function materializeStdio(
  draft: McpStdioServerDraft,
  existing: McpStdioServerConfig | undefined,
): McpStdioServerConfig {
  const env = patchSecretMap(existing?.env, draft.env);
  const args = draft.args ?? existing?.args;
  return {
    ...commonOf(draft),
    transport: 'stdio',
    command: draft.command,
    ...(args === undefined ? {} : { args }),
    ...(draft.cwd === undefined ? {} : { cwd: draft.cwd }),
    ...(env === undefined ? {} : { env }),
  };
}

function materializeHttp(
  draft: McpHttpServerDraft,
  existing: McpHttpServerConfig | undefined,
): McpHttpServerConfig {
  const bearer = patchSecret(existing?.bearer, draft.bearer);
  const headers = patchSecretMap(existing?.headers, draft.headers);
  const url = draft.url ?? existing?.url;
  if (url === undefined) {
    throw new Error('新增或切换到 HTTP 服务器时必须提供 URL。');
  }
  return {
    ...commonOf(draft),
    transport: 'streamable-http',
    url,
    ...(bearer === undefined ? {} : { bearer }),
    ...(headers === undefined ? {} : { headers }),
    ...(draft.allowInsecureHttp === undefined
      ? {}
      : { allowInsecureHttp: draft.allowInsecureHttp }),
  };
}

function patchSecret(
  current: McpSecretValue | undefined,
  patch: SecretPatch | undefined,
): McpSecretValue | undefined {
  if (patch === undefined || patch.operation === 'preserve') {
    return current;
  }
  return patch.operation === 'delete' ? undefined : patch.value;
}

function patchSecretMap(
  current: Readonly<Record<string, McpSecretValue>> | undefined,
  patches: Readonly<Record<string, SecretPatch>> | undefined,
): Readonly<Record<string, McpSecretValue>> | undefined {
  if (patches === undefined) {
    return current;
  }
  const next: Record<string, McpSecretValue> = { ...(current ?? {}) };
  for (const [name, patch] of Object.entries(patches)) {
    const value = patchSecret(next[name], patch);
    if (value === undefined) {
      delete next[name];
    } else {
      next[name] = value;
    }
  }
  return Object.keys(next).length === 0 ? undefined : next;
}

function connectionFingerprint(server: McpServerConfig): string {
  return stableJson(
    Object.fromEntries(
      Object.entries(server).filter(
        ([key]) => key !== 'enabled' && key !== 'name' && key !== 'toolApproval',
      ),
    ),
  );
}

function enabledAfterApprovalChange(server: McpServerConfig, approval: McpToolApproval): boolean {
  return server.toolApproval === 'ask' && approval === 'trusted' ? false : server.enabled;
}

function validate(config: McpConfigDoc): McpConfigDoc {
  return mcpConfigOf({ [MCP_CONFIG_KEY]: config });
}
