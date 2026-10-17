import { createHash } from 'node:crypto';

import { userDocKey, type ApprovalMatcher, type DocStore } from '@topos/core';

import { isMcpServerId } from './server-id.js';
import { stableJson } from './result.js';
import type { McpConfigDoc, McpServerConfig } from './types.js';
import { queueMcpDocUpdate } from './doc-update.js';

const WORKSPACE_APPROVALS_FILE = 'mcp-approvals.json';
const DIGEST_PATTERN = /^[0-9a-f]{64}$/u;

interface WorkspaceApprovalDoc {
  readonly version: 1;
  readonly servers: Readonly<Record<string, string>>;
}

export async function readMcpWorkspaceApprovalIds(
  docs: DocStore,
  workspaceDir: string,
  config: McpConfigDoc,
): Promise<Set<string>> {
  const stored = await readApprovalDoc(docs, approvalKeyOf(workspaceDir));
  const allowed = config.servers.flatMap((server) =>
    stored.servers[server.id] === mcpServerConnectionDigest(server) ? [server.id] : [],
  );
  return new Set(allowed);
}

export async function allowMcpServerInWorkspace(
  docs: DocStore,
  workspaceDir: string,
  server: McpServerConfig,
): Promise<void> {
  await queueMcpDocUpdate(docs, async () => {
    const key = approvalKeyOf(workspaceDir);
    const current = await readApprovalDoc(docs, key);
    const next: WorkspaceApprovalDoc = {
      version: 1,
      servers: { ...current.servers, [server.id]: mcpServerConnectionDigest(server) },
    };
    await docs.write(key, JSON.stringify(next, null, 2));
  });
}

export async function invalidateMcpWorkspaceApprovals(
  docs: DocStore,
  serverIds: ReadonlySet<string>,
  userId: string,
): Promise<void> {
  if (serverIds.size === 0) {
    return;
  }
  const keys = (await docs.list(userDocKey(userId))).filter((key) =>
    key.endsWith(`/${WORKSPACE_APPROVALS_FILE}`),
  );
  for (const key of keys) {
    const current = await readApprovalDoc(docs, key);
    const servers = Object.fromEntries(
      Object.entries(current.servers).filter(([id]) => !serverIds.has(id)),
    );
    if (Object.keys(servers).length !== Object.keys(current.servers).length) {
      await docs.write(key, JSON.stringify({ version: 1, servers }, null, 2));
    }
  }
}

export function mcpServerConnectionDigest(server: McpServerConfig): string {
  const connection = Object.fromEntries(
    Object.entries(server).filter(
      ([key]) =>
        key !== 'enabled' && key !== 'name' && key !== 'toolApproval' && key !== 'toolLoading',
    ),
  );
  return createHash('sha256').update(stableJson(connection)).digest('hex');
}

/** MCP 授权的结构化目标；连接配置变化会得到不同摘要，旧规则自然失效。 */
export function mcpApprovalMatcher(
  server: McpServerConfig,
  tool?: string,
): Extract<ApprovalMatcher, { readonly kind: 'external-tool' }> {
  return {
    kind: 'external-tool',
    provider: 'mcp',
    service: server.id,
    ...(tool === undefined ? {} : { tool }),
    configDigest: mcpServerConnectionDigest(server),
  };
}

/** 只由旧工作区授权迁移使用的稳定规则标识。 */
export function migratedMcpApprovalRuleId(server: McpServerConfig): string {
  return `legacy-mcp-${createHash('sha256').update(server.id).digest('hex').slice(0, 24)}`;
}

export function mcpServerAccessAddress(server: McpServerConfig): string {
  if (server.transport === 'stdio') {
    return `本地进程 · ${server.command}`;
  }
  const url = new URL(server.url);
  url.username = '';
  url.password = '';
  url.search = '';
  url.hash = '';
  return url.toString();
}

function approvalKeyOf(workspaceDir: string): string {
  return `${workspaceDir.replace(/[\\/]+$/u, '')}/${WORKSPACE_APPROVALS_FILE}`;
}

async function readApprovalDoc(docs: DocStore, key: string): Promise<WorkspaceApprovalDoc> {
  const raw = await docs.read(key);
  if (raw === null) {
    return { version: 1, servers: {} };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isApprovalDoc(parsed)) {
      return { version: 1, servers: {} };
    }
    return parsed;
  } catch {
    return { version: 1, servers: {} };
  }
}

function isApprovalDoc(value: unknown): value is WorkspaceApprovalDoc {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (record.version !== 1 || !isRecord(record.servers)) {
    return false;
  }
  return Object.entries(record.servers).every(
    ([id, digest]) =>
      isMcpServerId(id) && typeof digest === 'string' && DIGEST_PATTERN.test(digest),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
