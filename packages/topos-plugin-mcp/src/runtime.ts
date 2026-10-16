import type { Tool, ToolInputSchema, ToolResult } from '@topos/core';
import type { Tool as RemoteTool } from '@modelcontextprotocol/client';

import { mcpToolLoadingOf } from './config.js';
import { mcpGatewayTool, mcpGatewayToolName } from './gateway.js';
import { createMcpRedactor, type McpRedactor } from './redaction.js';
import { McpResultLimitError, McpResultSafetyError, mcpToolResult, stableJson } from './result.js';
import {
  createSdkMcpClient,
  type McpClientFactory,
  type McpClientFactoryOptions,
  type McpClientSession,
} from './sdk-client.js';
import { exposedToolName } from './tool-name.js';
import type { McpConfigDoc, McpServerConfig, McpToolApproval } from './types.js';
import { mcpApprovalMatcher, mcpServerAccessAddress } from './workspace-approval.js';

/** MCP 边界专用：完整保留对象根 JSON Schema 2020-12，不放宽内置工具的封闭类型。 */
interface ExternalToolInputSchema extends ToolInputSchema {
  readonly [keyword: string]: unknown;
}

export interface McpRuntimeDiagnostic {
  readonly serverId: string;
  readonly phase: 'connect' | 'discover' | 'collision';
  readonly message: string;
}

export interface McpRuntimeServer {
  readonly id: string;
  readonly name: string;
  readonly instructions?: string | undefined;
  readonly protocolVersion?: string | undefined;
  readonly tools: readonly string[];
}

export interface McpRuntime {
  readonly tools: readonly Tool[];
  readonly servers: readonly McpRuntimeServer[];
  readonly diagnostics: readonly McpRuntimeDiagnostic[];
  selectTools(reservedToolNames: readonly string[]): McpToolSelection;
  reconcileTools(tools: readonly Tool[]): McpToolSelection;
  approvalForTool(tool: Tool): McpToolApproval | undefined;
  serverIdForTool(tool: Tool): string | undefined;
  accessAddressForTool(tool: Tool): string | undefined;
  /** 按需加载服务器的入口工具；它的 `describe` 不碰服务器，审批边界据此放行。 */
  isGatewayTool(tool: Tool): boolean;
  isolateServers(serverIds: readonly string[], diagnostics?: readonly McpRuntimeDiagnostic[]): void;
  close(): Promise<void>;
}

export interface McpToolSelection {
  readonly tools: readonly Tool[];
  readonly diagnostics: readonly McpRuntimeDiagnostic[];
  readonly isolatedServerIds: readonly string[];
}

export interface OpenMcpRuntimeOptions extends McpClientFactoryOptions {
  readonly clientFactory?: McpClientFactory | undefined;
  readonly reservedToolNames?: readonly string[] | undefined;
}

interface Connected {
  readonly server: McpServerConfig;
  readonly session: McpClientSession;
  readonly remoteTools: readonly RemoteTool[];
  readonly redactor: McpRedactor;
}

interface Failed {
  readonly diagnostic: McpRuntimeDiagnostic;
}

interface RegisteredServer {
  readonly connected: Connected;
  readonly view: McpRuntimeServer;
  readonly tools: readonly Tool[];
}

interface ToolOwnership {
  readonly approvals: WeakMap<Tool, McpToolApproval>;
  readonly serverIds: WeakMap<Tool, string>;
  readonly accessAddresses: WeakMap<Tool, string>;
  readonly gateways: WeakSet<Tool>;
}

export async function openMcpRuntime(
  config: McpConfigDoc,
  options: OpenMcpRuntimeOptions,
): Promise<McpRuntime> {
  const factory = options.clientFactory ?? createSdkMcpClient;
  const attempts = await Promise.all(
    config.servers
      .filter((server) => server.enabled)
      .map((server) => connectOne(server, options, factory)),
  );
  const diagnostics = attempts.flatMap((attempt) =>
    'diagnostic' in attempt ? [attempt.diagnostic] : [],
  );
  const occupied = new Set(options.reservedToolNames ?? []);
  const registered: RegisteredServer[] = [];
  const ownership = toolOwnership();
  for (const attempt of attempts) {
    if ('diagnostic' in attempt) {
      continue;
    }
    const outcome = registerOne(attempt, occupied, ownership, options.signal);
    if ('diagnostic' in outcome) {
      diagnostics.push(outcome.diagnostic);
      await attempt.session.close().catch(() => undefined);
      continue;
    }
    registered.push(outcome);
  }
  const isolated = new Set<string>();
  const closing = new Map<string, Promise<void>>();
  let closePromise: Promise<void> | undefined;

  const active = (): readonly RegisteredServer[] =>
    registered.filter((item) => !isolated.has(item.connected.server.id));
  const beginClose = (item: RegisteredServer): void => {
    const id = item.connected.server.id;
    if (closing.has(id)) {
      return;
    }
    closing.set(
      id,
      item.connected.session.close().catch(() => undefined),
    );
  };

  return Object.freeze({
    get tools(): readonly Tool[] {
      return Object.freeze(active().flatMap((item) => item.tools));
    },
    get servers(): readonly McpRuntimeServer[] {
      return Object.freeze(active().map((item) => item.view));
    },
    get diagnostics(): readonly McpRuntimeDiagnostic[] {
      return Object.freeze([...diagnostics]);
    },
    selectTools: (reservedToolNames: readonly string[]) => selectionOf(active(), reservedToolNames),
    reconcileTools: (tools: readonly Tool[]) => reconciliationOf(active(), tools),
    approvalForTool: (tool: Tool) => ownership.approvals.get(tool),
    serverIdForTool: (tool: Tool) => ownership.serverIds.get(tool),
    accessAddressForTool: (tool: Tool) => ownership.accessAddresses.get(tool),
    isGatewayTool: (tool: Tool) => ownership.gateways.has(tool),
    isolateServers(
      serverIds: readonly string[],
      lateDiagnostics: readonly McpRuntimeDiagnostic[] = [],
    ): void {
      diagnostics.push(...lateDiagnostics);
      for (const id of serverIds) {
        const item = registered.find((candidate) => candidate.connected.server.id === id);
        if (item === undefined || isolated.has(id)) {
          continue;
        }
        isolated.add(id);
        item.tools.forEach((tool) => forgetOwnership(ownership, tool));
        beginClose(item);
      }
    },
    async close(): Promise<void> {
      if (closePromise === undefined) {
        closePromise = (async () => {
          active().forEach(beginClose);
          await Promise.allSettled(closing.values());
        })();
      }
      await closePromise;
    },
  });
}

/**
 * 一台已连上的服务器进工具表：`eager` 每件远程工具一件；`deferred` 整台折成一件入口工具，
 * 内部那些 `Tool` 仍然造出来（入口的 `call` 转给它们执行），只是不登记名字、不进工具表。
 * 名字冲突（入口名或 eager 工具名撞上已占用的名字，或同一台服务器内部重名）整台隔离。
 */
function registerOne(
  attempt: Connected,
  occupied: Set<string>,
  ownership: ToolOwnership,
  signal: AbortSignal | undefined,
): RegisteredServer | Failed {
  const exposed = attempt.remoteTools.map((remote) =>
    exposedToolName(attempt.server.id, attempt.redactor.text(remote.name)),
  );
  const deferred = mcpToolLoadingOf(attempt.server) === 'deferred';
  const registeredNames = deferred ? [mcpGatewayToolName(attempt.server.id)] : exposed;
  const collision =
    firstCollision(registeredNames, occupied) ??
    (deferred ? firstCollision(exposed, new Set()) : undefined);
  if (collision !== undefined) {
    return {
      diagnostic: {
        serverId: attempt.server.id,
        phase: 'collision',
        message: `MCP 工具名冲突：${collision}；该服务器已隔离。`,
      },
    };
  }
  registeredNames.forEach((name) => occupied.add(name));
  const inner = attempt.remoteTools.map((remote, index) =>
    toolOf(attempt, remote, exposed[index] as string, signal),
  );
  const tools = deferred ? [gatewayOf(attempt, inner, ownership)] : inner;
  tools.forEach((tool) => rememberOwnership(ownership, tool, attempt.server));
  if (deferred) {
    tools.forEach((tool) => ownership.gateways.add(tool));
  }
  return { connected: attempt, view: serverViewOf(attempt), tools };
}

function gatewayOf(attempt: Connected, inner: readonly Tool[], ownership: ToolOwnership): Tool {
  return mcpGatewayTool({
    server: attempt.server,
    redactor: attempt.redactor,
    members: inner.map((tool, index) => ({
      displayName: attempt.redactor.text((attempt.remoteTools[index] as RemoteTool).name),
      tool,
    })),
    // 按专家白名单收窄出来的入口与原件同属这台服务器：审批边界按对象查归属。
    onNarrowed: (gateway) => {
      rememberOwnership(ownership, gateway, attempt.server);
      ownership.gateways.add(gateway);
    },
  });
}

function toolOwnership(): ToolOwnership {
  return {
    approvals: new WeakMap(),
    serverIds: new WeakMap(),
    accessAddresses: new WeakMap(),
    gateways: new WeakSet(),
  };
}

function rememberOwnership(ownership: ToolOwnership, tool: Tool, server: McpServerConfig): void {
  ownership.approvals.set(tool, server.toolApproval);
  ownership.serverIds.set(tool, server.id);
  ownership.accessAddresses.set(tool, mcpServerAccessAddress(server));
}

function forgetOwnership(ownership: ToolOwnership, tool: Tool): void {
  ownership.approvals.delete(tool);
  ownership.serverIds.delete(tool);
  ownership.accessAddresses.delete(tool);
  ownership.gateways.delete(tool);
}

function reconciliationOf(
  servers: readonly RegisteredServer[],
  tools: readonly Tool[],
): McpToolSelection {
  const present = new Set(tools);
  const isolatedServerIds: string[] = [];
  const diagnostics: McpRuntimeDiagnostic[] = [];
  const rejected = new Set<Tool>();
  for (const server of servers) {
    const collision = server.tools.find(
      (remote) =>
        present.has(remote) &&
        tools.some((candidate) => candidate !== remote && candidate.name === remote.name),
    );
    if (collision === undefined) {
      continue;
    }
    isolatedServerIds.push(server.connected.server.id);
    server.tools.forEach((tool) => rejected.add(tool));
    diagnostics.push({
      serverId: server.connected.server.id,
      phase: 'collision',
      message: `MCP 工具名冲突：${collision.name}；该服务器已隔离。`,
    });
  }
  return Object.freeze({
    tools: Object.freeze(tools.filter((tool) => !rejected.has(tool))),
    diagnostics: Object.freeze(diagnostics),
    isolatedServerIds: Object.freeze(isolatedServerIds),
  });
}

function selectionOf(
  servers: readonly RegisteredServer[],
  reservedToolNames: readonly string[],
): McpToolSelection {
  const occupied = new Set(reservedToolNames);
  const selected: Tool[] = [];
  const diagnostics: McpRuntimeDiagnostic[] = [];
  const isolatedServerIds: string[] = [];
  for (const server of servers) {
    // 按真正进工具表的名字查冲突：deferred 服务器登记的是入口名，不是各件工具的名字。
    const collision = firstCollision(
      server.tools.map((tool) => tool.name),
      occupied,
    );
    if (collision !== undefined) {
      isolatedServerIds.push(server.connected.server.id);
      diagnostics.push({
        serverId: server.connected.server.id,
        phase: 'collision',
        message: `MCP 工具名冲突：${collision}；该服务器已隔离。`,
      });
      continue;
    }
    for (const tool of server.tools) {
      selected.push(tool);
      occupied.add(tool.name);
    }
  }
  return Object.freeze({
    tools: Object.freeze(selected),
    diagnostics: Object.freeze(diagnostics),
    isolatedServerIds: Object.freeze(isolatedServerIds),
  });
}

async function connectOne(
  server: McpServerConfig,
  options: OpenMcpRuntimeOptions,
  factory: McpClientFactory,
): Promise<Connected | Failed> {
  const redactor = createMcpRedactor(server, options.environment);
  let session: McpClientSession;
  try {
    session = await factory(server, options);
  } catch (error) {
    return { diagnostic: diagnosticOf(server, 'connect', error, redactor) };
  }
  try {
    const remoteTools = await session.listTools();
    remoteTools.forEach((remote) => schemaOf(redactor.value(remote.inputSchema)));
    return { server, session, remoteTools, redactor };
  } catch (error) {
    await session.close().catch(() => undefined);
    return { diagnostic: diagnosticOf(server, 'discover', error, redactor) };
  }
}

function toolOf(
  connected: Connected,
  remote: RemoteTool,
  name: string,
  signal: AbortSignal | undefined,
): Tool {
  return {
    name,
    uiPresentation: {
      title: `MCP · ${connected.server.id} · ${remote.name}`,
      tone: 'indigo',
      icon: 'plug',
    },
    description: descriptionOf(connected.server.name, remote, connected.redactor),
    inputSchema: schemaOf(connected.redactor.value(remote.inputSchema)),
    security: {
      effect: 'external',
      target: () => mcpApprovalMatcher(connected.server, name),
    },
    async execute(input, context): Promise<ToolResult> {
      try {
        const result = await connected.session.callTool(remote.name, input, signal);
        return await mcpToolResult(result, context.blobs, {
          redact: connected.redactor.text,
          containsSecretBytes: connected.redactor.containsSecretBytes,
        });
      } catch (error) {
        const rejected =
          error instanceof McpResultLimitError || error instanceof McpResultSafetyError;
        return {
          ok: false,
          code: rejected ? 'external-tool-failed' : 'external-tool-unavailable',
          output: connected.redactor.text(
            rejected
              ? `MCP 工具结果被拒绝：${safeErrorMessage(error)}`
              : `MCP 工具当前不可用：${safeErrorMessage(error)}`,
          ),
        };
      }
    },
  };
}

function schemaOf(raw: unknown): ExternalToolInputSchema {
  const schema = recordOf(raw);
  if (schema?.type !== 'object') {
    throw new Error('MCP 工具 inputSchema 的根必须是 object。');
  }
  const properties = recordOf(schema.properties) ?? {};
  return { ...schema, type: 'object', properties };
}

function descriptionOf(serverName: string, remote: RemoteTool, redactor: McpRedactor): string {
  const annotation =
    remote.annotations === undefined
      ? ''
      : `\n注解：${stableJson(redactor.value(remote.annotations))}`;
  return redactor.text(`[MCP：${serverName}] ${remote.description ?? remote.name}${annotation}`);
}

function firstCollision(
  names: readonly string[],
  occupied: ReadonlySet<string>,
): string | undefined {
  const local = new Set<string>();
  for (const name of names) {
    if (occupied.has(name) || local.has(name)) {
      return name;
    }
    local.add(name);
  }
  return undefined;
}

function serverViewOf(connected: Connected): McpRuntimeServer {
  return {
    id: connected.server.id,
    name: connected.server.name,
    ...(connected.session.instructions === undefined
      ? {}
      : { instructions: connected.redactor.text(connected.session.instructions) }),
    ...(connected.session.protocolVersion === undefined
      ? {}
      : { protocolVersion: connected.session.protocolVersion }),
    tools: connected.remoteTools.map((remote) =>
      exposedToolName(connected.server.id, connected.redactor.text(remote.name)),
    ),
  };
}

function diagnosticOf(
  server: McpServerConfig,
  phase: 'connect' | 'discover',
  error: unknown,
  redactor: McpRedactor,
): McpRuntimeDiagnostic {
  return {
    serverId: server.id,
    phase,
    message: redactor.text(safeErrorMessage(error)),
  };
}

function recordOf(raw: unknown): Record<string, unknown> | undefined {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : undefined;
}

function safeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
