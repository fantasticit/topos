/**
 * **工具桥的 Claude 传输：每个原生会话一个进程内工具服务。**
 *
 * SDK 对 `{ type: 'sdk', name, instance }` 里的 `instance` 只做一件事：`instance.connect(传输)`，
 * 之后程序发来的 MCP 消息经传输的 `onmessage` 递进来，回信走 `send`。所以这里不经 SDK 的
 * `createSdkMcpServer` / `tool()`（它们只收 zod 形状，实测原始 JSON Schema 会被当场拒收），而是
 * 自己答这几种消息——端口给的入参 JSON Schema 得以原样交给程序，本插件也不为此多一份依赖。
 * 入参校验不在这一层：平台执行工具前自己校验。
 *
 * 线上形状与下面三件事都取自真实一轮的记录（`research/session-tools-interface.md`「Claude 传输」）：
 *  - 这次调用的原生标识在 `params._meta['claudecode/toolUseId']`，等于事件流里工具块的 `id`；
 *  - 程序撤回调用（例如本轮被中断）时发 `notifications/cancelled`，带原请求的 `id`；
 *  - 工具带 `_meta['anthropic/alwaysLoad']` 时直接进提示，模型调用前不必先检索一次。
 */
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';

import type {
  ProviderToolDescriptor,
  ProviderToolResult,
  ProviderToolsPort,
  ProviderTurn,
} from '../ports.js';
import type { RequestId } from './json-rpc.js';
import { record } from './shared.js';
import { claudeBridgedName, TOOL_BRIDGE_SERVER } from './tool-bridge.js';

/** JSON-RPC 的标准错误（协议常量，不是产品文字）。 */
const METHOD_NOT_FOUND = { code: -32601, message: 'Method not found' };
const INVALID_PARAMS = { code: -32602, message: 'Invalid params' };
const INTERNAL_ERROR = { code: -32603, message: 'Internal error' };

export interface ClaudeToolBridge {
  /** 挂进会话选项 `mcpServers` 的那一份。 */
  readonly server: McpSdkServerConfigWithInstance;
  /** 每件工具给模型看的全名；写进 `allowedTools` 后引擎这一层不再询问，审批只剩平台闸门。 */
  readonly allowedTools: readonly string[];
  /**
   * 调用交给谁：**当前这一轮**的端口。服务随原生会话常驻，端口按轮取，所以每一轮开始时由会话
   * 换上这一轮的那一份（`claude-session.ts`）。
   */
  port: ProviderToolsPort;
}

/** SDK 交来的传输里本服务用到的那几格。 */
interface McpTransport {
  onmessage?: (message: unknown) => void;
  onclose?: () => void;
  start(): Promise<void>;
  send(message: unknown): Promise<void>;
}

type Answer =
  | { readonly result: unknown }
  | { readonly error: { readonly code: number; readonly message: string } };

/** 这一轮要桥接的工具：没有端口、平台装配失败（端口拒绝）都按没有工具，这一轮照常进行。 */
export async function claudeTurnTools(
  turn: Pick<ProviderTurn, 'tools'>,
): Promise<readonly ProviderToolDescriptor[]> {
  try {
    return (await turn.tools?.descriptors()) ?? [];
  } catch {
    return [];
  }
}

export function claudeToolBridge(
  descriptors: readonly ProviderToolDescriptor[],
  port: ProviderToolsPort,
): ClaudeToolBridge {
  const bridge: ClaudeToolBridge = {
    server: {
      type: 'sdk',
      name: TOOL_BRIDGE_SERVER,
      instance: {
        connect: (transport: McpTransport) => serve(transport, descriptors, () => bridge.port),
      } as unknown as McpSdkServerConfigWithInstance['instance'],
    },
    allowedTools: descriptors.map((descriptor) => claudeBridgedName(descriptor.name)),
    port,
  };
  return bridge;
}

function listed(descriptors: readonly ProviderToolDescriptor[]): unknown {
  return {
    tools: descriptors.map((descriptor) => ({
      name: descriptor.name,
      description: descriptor.description,
      inputSchema: descriptor.inputSchema,
      _meta: { 'anthropic/alwaysLoad': true },
    })),
  };
}

function serve(
  transport: McpTransport,
  descriptors: readonly ProviderToolDescriptor[],
  current: () => ProviderToolsPort,
): Promise<void> {
  /** 还没答复的调用，按请求标识记着各自的取消开关。 */
  const pending = new Map<RequestId, AbortController>();

  const invoke = async (id: RequestId, params: Record<string, unknown>): Promise<Answer> => {
    const callId = record(params._meta)['claudecode/toolUseId'];
    if (typeof params.name !== 'string' || typeof callId !== 'string' || callId === '') {
      return { error: INVALID_PARAMS };
    }
    const controller = new AbortController();
    pending.set(id, controller);
    try {
      const result: ProviderToolResult = await current().invoke(params.name, params.arguments, {
        callId,
        signal: controller.signal,
      });
      return { result };
    } catch {
      return { error: INTERNAL_ERROR };
    } finally {
      pending.delete(id);
    }
  };

  const answer = async (
    id: RequestId,
    method: unknown,
    params: Record<string, unknown>,
  ): Promise<Answer> => {
    if (method === 'initialize') {
      return {
        result: {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: TOOL_BRIDGE_SERVER, version: '1.0.0' },
        },
      };
    }
    if (method === 'tools/list') {
      return { result: listed(descriptors) };
    }
    if (method === 'tools/call') {
      return invoke(id, params);
    }
    return method === 'ping' ? { result: {} } : { error: METHOD_NOT_FOUND };
  };

  transport.onmessage = (raw) => {
    const message = record(raw);
    const params = record(message.params);
    const { id } = message;
    if (typeof message.method !== 'string') {
      return;
    }
    if (typeof id !== 'string' && typeof id !== 'number') {
      if (message.method === 'notifications/cancelled') {
        pending.get(params.requestId as RequestId)?.abort();
      }
      return;
    }
    void answer(id, message.method, params)
      .then((body) => transport.send({ jsonrpc: '2.0', id, ...body }))
      // 传输已关（会话收场）时答复无处可送，不算错误。
      .catch(() => undefined);
  };
  transport.onclose = () => {
    for (const controller of pending.values()) {
      controller.abort();
    }
    pending.clear();
  };
  return transport.start();
}
