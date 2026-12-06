/**
 * 每台 MCP 服务器最近一次的连接诊断，按用户存在本插件的集成目录，设置页重开后照样看得到。
 *
 * 写入的时机只有这几处，判据各一句：
 *
 *  - 连接测试（`mcp.test` / `mcp.activate`）：记下完整结果，通过与未通过都记。
 *  - 运行时连不上、发现工具失败、工具撞名被隔离：记为未通过，原因取运行时诊断。
 *  - 运行时工具调用在连接层失败（调用抛错，不含用户取消）：记为未通过。
 *  - 运行时重新连上：只清掉先前的「未通过」，不写「通过」——运行时不展开完整工具目录，
 *    写一份残缺的工具清单会让详情页说假话。
 *
 * 每条记录带连接配置摘要（与工作区授权同一个 `mcpServerConnectionDigest`）；配置一改，
 * 读出时即不再采信，不必在每个改配置的入口逐一清理。
 */
import path from 'node:path';

import type { DocStore } from '@topos/core';

import { queueMcpDocUpdate } from './doc-update.js';
import { createMcpRedactor } from './redaction.js';
import type { McpClientFactory } from './sdk-client.js';
import type { McpConfigDoc, McpServerConfig } from './types.js';
import { mcpServerConnectionDigest } from './workspace-approval.js';

const STATUS_FILE = 'mcp-server-status.json';

/** 与连接测试结果同形：设置页按同一份渲染。 */
export interface McpServerStatusResult {
  readonly ok: boolean;
  readonly servers: readonly unknown[];
  readonly tools: readonly unknown[];
  readonly diagnostics: readonly {
    readonly serverId: string;
    readonly phase: string;
    readonly message: string;
  }[];
}

interface StoredStatus {
  readonly digest: string;
  readonly checkedAt: string;
  readonly result: McpServerStatusResult;
}

type StatusDoc = { readonly version: 1; readonly servers: Record<string, StoredStatus> };

function keyOf(integrationRoot: string): string {
  return path.join(integrationRoot, STATUS_FILE);
}

async function readDoc(docs: DocStore, integrationRoot: string): Promise<StatusDoc> {
  try {
    const raw = await docs.read(keyOf(integrationRoot));
    const parsed = raw === null ? undefined : (JSON.parse(raw) as Partial<StatusDoc>);
    if (parsed?.version === 1 && typeof parsed.servers === 'object' && parsed.servers !== null) {
      return { version: 1, servers: { ...parsed.servers } };
    }
  } catch {
    // 记录损坏按没有记录处理：它只是诊断，不是配置。
  }
  return { version: 1, servers: {} };
}

function updateStatuses(
  docs: DocStore,
  integrationRoot: string,
  change: (servers: Record<string, StoredStatus>) => boolean,
): Promise<void> {
  return queueMcpDocUpdate(docs, async () => {
    const doc = await readDoc(docs, integrationRoot);
    if (change(doc.servers)) {
      await docs.write(keyOf(integrationRoot), `${JSON.stringify(doc, null, 2)}\n`);
    }
  });
}

/** 记下一台服务器的最新诊断。 */
export function recordMcpServerStatus(
  docs: DocStore,
  integrationRoot: string,
  server: McpServerConfig,
  result: McpServerStatusResult,
): Promise<void> {
  return updateStatuses(docs, integrationRoot, (servers) => {
    servers[server.id] = {
      digest: mcpServerConnectionDigest(server),
      checkedAt: new Date().toISOString(),
      result,
    };
    return true;
  });
}

/** 记一次未通过：只有原因，没有工具。 */
export function recordMcpServerFailure(
  docs: DocStore,
  integrationRoot: string,
  server: McpServerConfig,
  phase: string,
  message: string,
): Promise<void> {
  return recordMcpServerStatus(docs, integrationRoot, server, {
    ok: false,
    servers: [],
    tools: [],
    diagnostics: [{ serverId: server.id, phase, message }],
  });
}

/** 运行时重新连上：清掉同一配置下先前的未通过；通过的记录保留。 */
export function clearMcpServerFailure(
  docs: DocStore,
  integrationRoot: string,
  server: McpServerConfig,
): Promise<void> {
  return updateStatuses(docs, integrationRoot, (servers) => {
    const stored = servers[server.id];
    if (stored === undefined || stored.result.ok) {
      return false;
    }
    delete servers[server.id];
    return true;
  });
}

/** 一次运行打开连接之后：连不上、发现失败的记为未通过，连上的清掉先前的未通过。 */
export async function recordMcpRuntimeStatuses(
  docs: DocStore,
  integrationRoot: string,
  config: McpConfigDoc,
  runtime: {
    readonly servers: readonly { readonly id: string }[];
    readonly diagnostics: readonly McpServerStatusResult['diagnostics'][number][];
  },
): Promise<void> {
  const byId = new Map(config.servers.map((server) => [server.id, server]));
  for (const diagnostic of runtime.diagnostics) {
    const server = byId.get(diagnostic.serverId);
    if (server !== undefined) {
      await recordMcpServerFailure(
        docs,
        integrationRoot,
        server,
        diagnostic.phase,
        diagnostic.message,
      );
    }
  }
  for (const connected of runtime.servers) {
    const server = byId.get(connected.id);
    if (server !== undefined) {
      await clearMcpServerFailure(docs, integrationRoot, server);
    }
  }
}

/** 当前配置下仍然有效的诊断（摘要对得上的），按服务器标识给出。 */
export async function readMcpServerStatuses(
  docs: DocStore,
  integrationRoot: string,
  config: McpConfigDoc,
): Promise<Readonly<Record<string, McpServerStatusResult>>> {
  const { servers } = await readDoc(docs, integrationRoot);
  const valid: Record<string, McpServerStatusResult> = {};
  for (const server of config.servers) {
    const stored = servers[server.id];
    if (stored !== undefined && stored.digest === mcpServerConnectionDigest(server)) {
      valid[server.id] = stored.result;
    }
  }
  return valid;
}

/**
 * 给客户端工厂套一层：会话上的工具调用抛错（连接层失败）时记为未通过，再原样抛出。
 * 调用方的取消信号已中止时不记——那是用户停下，不是服务器坏了。原因按这台服务器的
 * 凭据遮罩，与运行时诊断同一条规矩。
 */
export function statusRecordingFactory(
  factory: McpClientFactory,
  onCallFailure: (server: McpServerConfig, message: string) => void,
): McpClientFactory {
  return async (server, options) => {
    const session = await factory(server, options);
    const redactor = createMcpRedactor(server, options.environment);
    return {
      ...session,
      listTools: () => session.listTools(),
      close: () => session.close(),
      async callTool(name, input, signal) {
        try {
          return await session.callTool(name, input, signal);
        } catch (error) {
          if ((signal ?? options.signal)?.aborted !== true) {
            onCallFailure(
              server,
              redactor.text(error instanceof Error ? error.message : String(error)),
            );
          }
          throw error;
        }
      },
    };
  };
}
