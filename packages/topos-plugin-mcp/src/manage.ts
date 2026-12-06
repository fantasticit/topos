import type { DocStore, SystemConfig } from '@topos/core';
import { mutateSystemConfig, readSystemConfig } from '@topos/core';

import { mcpConfigOf } from './config.js';
import { queueMcpDocUpdate } from './doc-update.js';
import {
  invalidateMcpWorkspaceApprovals,
  mcpServerConnectionDigest,
} from './workspace-approval.js';
import {
  MCP_CONFIG_KEY,
  type McpConfigDoc,
  type McpHttpServerConfig,
  type McpHttpServerDraft,
  type McpSecretValue,
  type McpServerCommon,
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
    existing !== undefined &&
    mcpServerConnectionDigest(existing) !== mcpServerConnectionDigest(candidate);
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

/**
 * 改配置。连接配置变了或服务被移除时，**当前用户**名下各工作区里按旧配置给出的
 * 授权一并作废；其它用户的授权由读取时的摘要比对兜底（摘要对不上就不采信）。
 */
export async function updateMcpConfig(
  docs: DocStore,
  update: (current: McpConfigDoc) => McpConfigDoc,
  userId: string,
): Promise<McpConfigDoc> {
  return queueMcpDocUpdate(docs, () =>
    mutateSystemConfig(docs, async (system) => {
      const current = mcpConfigOf(system.extensions ?? {});
      const next = update(current);
      await invalidateMcpWorkspaceApprovals(docs, changedConnectionIds(current, next), userId);
      return { config: withMcpConfig(system, next), result: next };
    }),
  );
}

function changedConnectionIds(current: McpConfigDoc, next: McpConfigDoc): Set<string> {
  const before = new Map(current.servers.map((server) => [server.id, server]));
  const after = new Map(next.servers.map((server) => [server.id, server]));
  const changed = new Set<string>();
  for (const [id, server] of after) {
    const previous = before.get(id);
    if (
      previous === undefined ||
      mcpServerConnectionDigest(previous) !== mcpServerConnectionDigest(server)
    ) {
      changed.add(id);
    }
  }
  for (const id of before.keys()) {
    if (!after.has(id)) {
      changed.add(id);
    }
  }
  return changed;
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
  // 公共段先按原始的 existing 算：工具加载方式不随传输走，切换传输也保留。
  const common = commonOf(draft, existing);
  if (draft.transport === 'stdio') {
    return materializeStdio(draft, existing?.transport === 'stdio' ? existing : undefined, common);
  }
  return materializeHttp(
    draft,
    existing?.transport === 'streamable-http' ? existing : undefined,
    common,
  );
}

type MaterializedCommon = Omit<McpServerCommon, 'connectTimeoutMs' | 'callTimeoutMs'> &
  Partial<Pick<McpServerCommon, 'connectTimeoutMs' | 'callTimeoutMs'>>;

function commonOf(
  draft: McpServerDraft,
  existing: McpServerConfig | undefined,
): MaterializedCommon {
  // 草稿没带这一格就保留已存值：界面与命令行只传自己认识的字段，不得把旧值静默改写。
  const toolLoading = draft.toolLoading ?? existing?.toolLoading;
  return {
    id: draft.id,
    name: draft.name,
    enabled: false,
    toolApproval: draft.toolApproval,
    ...(toolLoading === undefined ? {} : { toolLoading }),
    ...(draft.connectTimeoutMs === undefined ? {} : { connectTimeoutMs: draft.connectTimeoutMs }),
    ...(draft.callTimeoutMs === undefined ? {} : { callTimeoutMs: draft.callTimeoutMs }),
  };
}

function materializeStdio(
  draft: McpStdioServerDraft,
  existing: McpStdioServerConfig | undefined,
  common: MaterializedCommon,
): McpStdioServerConfig {
  const env = patchSecretMap(existing?.env, draft.env);
  const args = draft.args ?? existing?.args;
  return {
    ...common,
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
  common: MaterializedCommon,
): McpHttpServerConfig {
  const bearer = patchSecret(existing?.bearer, draft.bearer);
  const headers = patchSecretMap(existing?.headers, draft.headers);
  const url = draft.url ?? existing?.url;
  if (url === undefined) {
    throw new Error('新增或切换到 HTTP 服务器时必须提供 URL。');
  }
  return {
    ...common,
    transport: 'streamable-http',
    url,
    ...(bearer === undefined ? {} : { bearer }),
    ...(headers === undefined ? {} : { headers }),
    ...(draft.allowInsecureHttp === undefined
      ? {}
      : { allowInsecureHttp: draft.allowInsecureHttp }),
    // 草稿不带传输细分：编辑一台旧式 SSE 服务器时沿用已存的标记。
    ...(existing?.legacySse === true ? { legacySse: true } : {}),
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

function enabledAfterApprovalChange(server: McpServerConfig, approval: McpToolApproval): boolean {
  return server.toolApproval === 'ask' && approval === 'trusted' ? false : server.enabled;
}

function validate(config: McpConfigDoc): McpConfigDoc {
  return mcpConfigOf({ [MCP_CONFIG_KEY]: config });
}
