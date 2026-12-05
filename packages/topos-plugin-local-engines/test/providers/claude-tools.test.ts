/**
 * Claude Code 的进程内工具服务（`claude-tools.ts`）：SDK 只对服务实例调 `connect(传输)`，之后经传输
 * 递 MCP 消息。这里用一个记下收发的传输直接驱动它——消息形状取自真实一轮的线上记录
 * （`research/session-tools-interface.md`「Claude 传输」）。
 */
import { describe, expect, it, vi } from 'vitest';

import type { ProviderToolDescriptor, ProviderToolResult } from '@/ports.js';
import { claudeToolBridge } from '@/providers/claude-tools.js';
import {
  claudeBridgedName,
  TOOL_BRIDGE_SERVER,
  turnToolDescriptors,
} from '@/providers/tool-bridge.js';
import { fakeToolsPort, portText } from '@test/fixtures/engine/fake-tools-port.js';

const PAGE: ProviderToolDescriptor = {
  name: 'page_open',
  description: '打开一个页面',
  inputSchema: {
    type: 'object',
    properties: { url: { type: 'string' } },
    required: ['url'],
    additionalProperties: false,
  },
  kind: 'fetch',
  presentation: { title: '打开页面', tone: 'blue', icon: 'globe' },
};
const NOTE: ProviderToolDescriptor = {
  name: 'note_add',
  description: '记一条笔记',
  inputSchema: { type: 'object', properties: {} },
};
const TOOL_USE = 'toolu_01DJUJHBgYrf3Qt5eCgrVK8N';

interface Wire {
  readonly sent: Record<string, unknown>[];
  receive(message: Record<string, unknown>): void;
  close(): void;
}

/** SDK 那一侧的传输：服务把 `onmessage` 挂上来，回信走 `send`。 */
async function connect(bridge: ReturnType<typeof claudeToolBridge>): Promise<Wire> {
  const sent: Record<string, unknown>[] = [];
  const transport: {
    onmessage?: (message: unknown) => void;
    onclose?: () => void;
    start(): Promise<void>;
    send(message: unknown): Promise<void>;
    close(): Promise<void>;
  } = {
    start: async () => undefined,
    send: async (message) => void sent.push(message as Record<string, unknown>),
    close: async () => transport.onclose?.(),
  };
  await (
    bridge.server.instance as unknown as { connect(transport: unknown): Promise<void> }
  ).connect(transport);
  return {
    sent,
    receive: (message) => transport.onmessage?.({ jsonrpc: '2.0', ...message }),
    close: () => transport.onclose?.(),
  };
}

/** `toolUseId` 给 `null` 即不带工具调用标识。 */
function call(id: number, name: string, args: unknown, toolUseId: string | null = TOOL_USE) {
  return {
    id,
    method: 'tools/call',
    params: {
      name,
      arguments: args,
      _meta: {
        ...(toolUseId === null ? {} : { 'claudecode/toolUseId': toolUseId }),
        progressToken: id,
      },
    },
  };
}

const replyTo = (wire: Wire, id: unknown) => wire.sent.find((message) => message.id === id);

describe('进程内工具服务：握手与工具清单', () => {
  it('服务配置是进程内类型、用工具桥的服务名；放行名单逐件列全名', () => {
    const bridge = claudeToolBridge([PAGE, NOTE], fakeToolsPort([PAGE, NOTE]));
    expect(bridge.server.type).toBe('sdk');
    expect(bridge.server.name).toBe(TOOL_BRIDGE_SERVER);
    expect(bridge.allowedTools).toEqual([
      claudeBridgedName('page_open'),
      claudeBridgedName('note_add'),
    ]);
  });

  it('握手沿用对方的协议版本并声明有工具', async () => {
    const wire = await connect(claudeToolBridge([PAGE], fakeToolsPort([PAGE])));
    wire.receive({ id: 'init', method: 'initialize', params: { protocolVersion: '2025-11-25' } });
    wire.receive({ method: 'notifications/initialized' });
    wire.receive({ id: 'after', method: 'ping' });
    await vi.waitFor(() => expect(replyTo(wire, 'after')).toBeDefined());
    expect(wire.sent).toHaveLength(2);
    const result = replyTo(wire, 'init')!.result as Record<string, unknown>;
    expect(result.protocolVersion).toBe('2025-11-25');
    expect(result.capabilities).toEqual({ tools: {} });
    expect((result.serverInfo as { name: string }).name).toBe(TOOL_BRIDGE_SERVER);
    // 等待说明只给 Codex 传输（代码模式的 exec 会让出）；Claude 的调用不让出，不带这段话。
    expect(result).not.toHaveProperty('instructions');
  });

  it('工具清单原样带出入参的 JSON Schema，并逐件标成常驻加载', async () => {
    const wire = await connect(claudeToolBridge([PAGE, NOTE], fakeToolsPort([PAGE, NOTE])));
    wire.receive({ id: 'list', method: 'tools/list' });
    await vi.waitFor(() => expect(replyTo(wire, 'list')).toBeDefined());
    const { tools } = replyTo(wire, 'list')!.result as { tools: Record<string, unknown>[] };
    expect(tools.map((tool) => tool.name)).toEqual(['page_open', 'note_add']);
    expect(tools[0]!.description).toBe(PAGE.description);
    expect(tools[0]!.inputSchema).toEqual(PAGE.inputSchema);
    expect(tools.map((tool) => tool._meta)).toEqual([
      { 'anthropic/alwaysLoad': true },
      { 'anthropic/alwaysLoad': true },
    ]);
  });

  it('探活有答复；不认识的请求按协议报「没有这个方法」，不认识的通知不答', async () => {
    const wire = await connect(claudeToolBridge([PAGE], fakeToolsPort([PAGE])));
    wire.receive({ method: 'notifications/roots/list_changed' });
    wire.receive({ id: 1, method: 'ping' });
    wire.receive({ id: 2, method: 'resources/list' });
    await vi.waitFor(() => expect(replyTo(wire, 2)).toBeDefined());
    expect(replyTo(wire, 1)!.result).toEqual({});
    expect((replyTo(wire, 2)!.error as { code: number }).code).toBe(-32601);
    expect(wire.sent).toHaveLength(2);
  });
});

describe('进程内工具服务：调用', () => {
  it('端口收到的调用标识是这次工具调用的原生标识，结果原样交回', async () => {
    const port = fakeToolsPort([PAGE]);
    const wire = await connect(claudeToolBridge([PAGE], port));
    wire.receive(call(2, 'page_open', { url: 'http://127.0.0.1:8080/' }));
    await vi.waitFor(() => expect(replyTo(wire, 2)).toBeDefined());
    expect(port.calls).toHaveLength(1);
    expect(port.calls[0]!.name).toBe('page_open');
    expect(port.calls[0]!.input).toEqual({ url: 'http://127.0.0.1:8080/' });
    expect(port.calls[0]!.callId).toBe(TOOL_USE);
    expect(replyTo(wire, 2)!.result).toEqual({
      content: [{ type: 'text', text: portText(port.calls[0]!) }],
      isError: false,
    });
  });

  it('端口给的失败结果也原样交回，不改成协议错误', async () => {
    const failed: ProviderToolResult = {
      content: [{ type: 'text', text: 'rejected' }],
      isError: true,
    };
    const port = fakeToolsPort([PAGE], () => failed);
    const wire = await connect(claudeToolBridge([PAGE], port));
    wire.receive(call(3, 'page_open', {}));
    await vi.waitFor(() => expect(replyTo(wire, 3)).toBeDefined());
    expect(replyTo(wire, 3)!.result).toEqual(failed);
  });

  it('对方撤回这次请求：端口那次调用的取消信号随之中止，别的调用不受影响', async () => {
    const port = fakeToolsPort([PAGE], () => new Promise<ProviderToolResult>(() => undefined));
    const wire = await connect(claudeToolBridge([PAGE], port));
    wire.receive(call(2, 'page_open', {}, 'toolu_a'));
    wire.receive(call(3, 'page_open', {}, 'toolu_b'));
    await vi.waitFor(() => expect(port.calls).toHaveLength(2));
    expect(port.calls.map((one) => one.signal.aborted)).toEqual([false, false]);
    wire.receive({ method: 'notifications/cancelled', params: { requestId: 2 } });
    expect(port.calls.map((one) => one.signal.aborted)).toEqual([true, false]);
  });

  it('传输关闭：还在等的调用全部中止', async () => {
    const port = fakeToolsPort([PAGE], () => new Promise<ProviderToolResult>(() => undefined));
    const wire = await connect(claudeToolBridge([PAGE], port));
    wire.receive(call(2, 'page_open', {}));
    await vi.waitFor(() => expect(port.calls).toHaveLength(1));
    wire.close();
    expect(port.calls[0]!.signal.aborted).toBe(true);
  });

  it('请求里没有工具调用标识：不调端口，按协议报参数不合法', async () => {
    const port = fakeToolsPort([PAGE]);
    const wire = await connect(claudeToolBridge([PAGE], port));
    wire.receive(call(2, 'page_open', {}, null));
    await vi.waitFor(() => expect(replyTo(wire, 2)).toBeDefined());
    expect(port.calls).toHaveLength(0);
    expect((replyTo(wire, 2)!.error as { code: number }).code).toBe(-32602);
  });

  it('换了一轮：调用落到新换上的端口，旧端口不再收到', async () => {
    const first = fakeToolsPort([PAGE]);
    const second = fakeToolsPort([PAGE]);
    const bridge = claudeToolBridge([PAGE], first);
    const wire = await connect(bridge);
    wire.receive(call(2, 'page_open', {}, 'toolu_a'));
    await vi.waitFor(() => expect(replyTo(wire, 2)).toBeDefined());
    bridge.port = second;
    wire.receive(call(3, 'page_open', {}, 'toolu_b'));
    await vi.waitFor(() => expect(replyTo(wire, 3)).toBeDefined());
    expect(first.calls.map((one) => one.callId)).toEqual(['toolu_a']);
    expect(second.calls.map((one) => one.callId)).toEqual(['toolu_b']);
  });
});

describe('这一轮要桥接的工具', () => {
  it('有端口：就是端口给的那一份', async () => {
    expect(await turnToolDescriptors({ tools: fakeToolsPort([PAGE, NOTE]) })).toEqual([PAGE, NOTE]);
  });

  it('没有端口，或平台装配失败（端口拒绝）：都是空表', async () => {
    const failing = fakeToolsPort(() => Promise.reject(new Error('assembly failed')));
    expect(await turnToolDescriptors({})).toEqual([]);
    expect(await turnToolDescriptors({ tools: failing })).toEqual([]);
  });
});
