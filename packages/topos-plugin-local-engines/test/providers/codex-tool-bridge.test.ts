/**
 * Codex 的本机 HTTP 工具桥（`codex-tool-bridge.ts`）：真的起监听，用 Node 自带的 HTTP 客户端按真实
 * app-server 的请求形状去连。断言只看状态码、JSON-RPC 的结果或错误、端口替身收到了什么。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProviderToolDescriptor, ProviderToolResult } from '@/ports.js';
import {
  CODEX_BRIDGE_BODY_LIMIT,
  CODEX_TOOL_WAIT_MS,
  CodexToolBridge,
  type CodexBridgeSession,
} from '@/providers/codex-tool-bridge.js';
import {
  fakeToolsPort,
  portText,
  type FakePortCall,
  type FakeToolsPort,
} from '@test/fixtures/engine/fake-tools-port.js';
import { callMeta, mcpPost, mcpSend, toolCall } from '@test/fixtures/engine/mcp-http-client.js';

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
const THREAD = '01a239e4-46e7-7000-8000-000000000001';
const TURN = '01a239e4-4cfb-7000-8000-000000000002';
const CALL = 'exec-36e37e07-bda2-40b5-ad55-da364fcd337f';

const bridges: CodexToolBridge[] = [];

function newBridge(): CodexToolBridge {
  const bridge = new CodexToolBridge();
  bridges.push(bridge);
  return bridge;
}

afterEach(async () => {
  await Promise.all(bridges.splice(0).map((bridge) => bridge.dispose()));
});

interface Mounted {
  readonly session: CodexBridgeSession;
  readonly port: FakeToolsPort;
  /** 当前轮次；用例改它来模拟换轮与轮次结束。 */
  turn: string | undefined;
}

/** 登记一条会话并挂上一轮：端口、工具表、线程号与当前轮次。 */
async function mount(
  bridge: CodexToolBridge,
  key: string,
  options: {
    readonly thread?: string;
    readonly answer?: Parameters<typeof fakeToolsPort>[1];
  } = {},
): Promise<Mounted> {
  const session = await bridge.register(key);
  const port = fakeToolsPort([PAGE], options.answer);
  const mounted: Mounted = { session, port, turn: TURN };
  session.turn(port, [PAGE]);
  session.thread(options.thread ?? THREAD, () => mounted.turn);
  return mounted;
}

function call(mounted: Mounted, meta = callMeta(THREAD, TURN, CALL), id = 2) {
  return mcpPost(mounted.session.url, toolCall(id, 'page_open', { url: 'u' }, meta), {
    token: mounted.session.token,
  });
}

function errorCode(reply: { readonly json: Record<string, unknown> | undefined }): unknown {
  return (reply.json?.error as { code?: unknown } | undefined)?.code;
}

describe('握手、列工具与调用', () => {
  it('握手沿用对方的协议版本并声明工具能力，通知不带正文', async () => {
    const mounted = await mount(newBridge(), 's1');
    const { url, token } = mounted.session;
    const hello = await mcpPost(
      url,
      { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { token },
    );
    expect(hello.status).toBe(200);
    expect(hello.json).toMatchObject({
      jsonrpc: '2.0',
      id: 0,
      result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } },
    });
    const ready = await mcpPost(
      url,
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { token },
    );
    expect(ready).toMatchObject({ status: 202, text: '' });
  });

  it('握手带服务说明：exec 首行的等待时长指令落在程序给模型的命名空间摘要截断之前', async () => {
    const mounted = await mount(newBridge(), 's1');
    const hello = await mcpPost(
      mounted.session.url,
      { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { token: mounted.session.token },
    );
    const { instructions } = hello.json?.result as { instructions?: unknown };
    expect(typeof instructions).toBe('string');
    // 程序把服务说明截到约 250 个字符挂在命名空间清单后面；指令要在截断之前完整出现。
    const pragma = `// @exec: {"yield_time_ms": ${CODEX_TOOL_WAIT_MS}}`;
    const at = (instructions as string).indexOf(pragma);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at + pragma.length).toBeLessThanOrEqual(200);
    // 等得过插件最长的等待（8 分钟），又在桥的工具超时（600 秒）之前交回。
    expect(CODEX_TOOL_WAIT_MS).toBeGreaterThan(480_000);
    expect(CODEX_TOOL_WAIT_MS).toBeLessThan(600_000);
  });

  it('工具清单里的入参 Schema 是端口给的那一份', async () => {
    const mounted = await mount(newBridge(), 's1');
    const listed = await mcpPost(
      mounted.session.url,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { token: mounted.session.token },
    );
    expect(listed.json?.result).toEqual({
      tools: [{ name: PAGE.name, description: PAGE.description, inputSchema: PAGE.inputSchema }],
    });
  });

  it('调一件工具：端口收到名字与入参，结果回到客户端', async () => {
    const mounted = await mount(newBridge(), 's1');
    const reply = await call(mounted);
    expect(mounted.port.calls).toMatchObject([{ name: 'page_open', input: { url: 'u' } }]);
    expect(reply.status).toBe(200);
    expect(reply.json).toEqual({
      jsonrpc: '2.0',
      id: 2,
      result: {
        content: [{ type: 'text', text: portText(mounted.port.calls[0]!) }],
        isError: false,
      },
    });
  });

  it('调用标识取请求里的 callId，不是请求序号', async () => {
    const mounted = await mount(newBridge(), 's1');
    await call(mounted, callMeta(THREAD, TURN, CALL), 7);
    expect(mounted.port.calls.map((one) => one.callId)).toEqual([CALL]);
  });

  it('请求里没有 callId 时不调端口', async () => {
    const mounted = await mount(newBridge(), 's1');
    const reply = await call(mounted, callMeta(THREAD, TURN, undefined));
    expect(errorCode(reply)).toBe(-32602);
    expect(mounted.port.calls).toEqual([]);
  });

  it('不认识的方法按协议回错误，ping 回空结果', async () => {
    const mounted = await mount(newBridge(), 's1');
    const { url, token } = mounted.session;
    const unknown = await mcpPost(url, { jsonrpc: '2.0', id: 3, method: 'nope' }, { token });
    expect(errorCode(unknown)).toBe(-32601);
    const ping = await mcpPost(url, { jsonrpc: '2.0', id: 4, method: 'ping' }, { token });
    expect(ping.json).toEqual({ jsonrpc: '2.0', id: 4, result: {} });
  });
});

describe('请求防线', () => {
  it('没登记的路径与令牌不对的请求都是 401，两者的应答没有差别', async () => {
    const mounted = await mount(newBridge(), 's1');
    const { url, token } = mounted.session;
    const body = toolCall(2, 'page_open', {}, callMeta(THREAD, TURN, CALL));
    const stranger = await mcpPost(new URL('/not-registered', url).href, body, { token });
    const wrong = await mcpPost(url, body, { token: `${token}x` });
    const missing = await mcpPost(url, body);
    expect([stranger.status, wrong.status, missing.status]).toEqual([401, 401, 401]);
    expect(wrong.text).toBe(stranger.text);
    expect(missing.text).toBe(stranger.text);
    expect(mounted.port.calls).toEqual([]);
  });

  it('令牌只差前缀大小写以外的任何一位都不放行', async () => {
    const mounted = await mount(newBridge(), 's1');
    const { url, token } = mounted.session;
    const flipped = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    const reply = await mcpPost(
      url,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      {
        token: flipped,
      },
    );
    expect(reply.status).toBe(401);
  });

  it('带 Origin 头的请求一律拒绝', async () => {
    const mounted = await mount(newBridge(), 's1');
    const { url, token } = mounted.session;
    const reply = await mcpPost(url, toolCall(2, 'page_open', {}, callMeta(THREAD, TURN, CALL)), {
      token,
      headers: { origin: new URL(url).origin },
    });
    expect(reply.status).toBe(403);
    expect(mounted.port.calls).toEqual([]);
  });

  it('Host 头不是本机回环地址加端口的一律拒绝', async () => {
    const mounted = await mount(newBridge(), 's1');
    const { url, token } = mounted.session;
    const port = new URL(url).port;
    for (const host of [`localhost:${port}`, '127.0.0.1', `127.0.0.1:1${port}`]) {
      const reply = await mcpPost(
        url,
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        {
          token,
          headers: { host },
        },
      );
      expect(reply.status).toBe(403);
    }
  });

  it('注销之后同一路径回 401', async () => {
    const bridge = newBridge();
    const mounted = await mount(bridge, 's1');
    bridge.release('s1');
    const reply = await call(mounted);
    expect(reply.status).toBe(401);
    expect(mounted.port.calls).toEqual([]);
  });

  it('线程号与登记的不符：不执行', async () => {
    const mounted = await mount(newBridge(), 's1');
    const reply = await call(mounted, callMeta('another-thread', TURN, CALL));
    expect(errorCode(reply)).toBe(-32600);
    expect(mounted.port.calls).toEqual([]);
  });

  it('线程还没登记时的调用不执行', async () => {
    const session = await newBridge().register('s1');
    const port = fakeToolsPort([PAGE]);
    session.turn(port, [PAGE]);
    const reply = await mcpPost(
      session.url,
      toolCall(2, 'page_open', {}, callMeta(THREAD, TURN, CALL)),
      { token: session.token },
    );
    expect(errorCode(reply)).toBe(-32600);
    expect(port.calls).toEqual([]);
  });

  it('轮次不是当前轮次：迟到的调用不执行', async () => {
    const mounted = await mount(newBridge(), 's1');
    const late = await call(mounted, callMeta(THREAD, 'previous-turn', CALL));
    expect(errorCode(late)).toBe(-32600);
    mounted.turn = undefined;
    const idle = await call(mounted);
    expect(errorCode(idle)).toBe(-32600);
    expect(mounted.port.calls).toEqual([]);
  });

  it('请求体超过上限：413，不执行', async () => {
    const mounted = await mount(newBridge(), 's1');
    const reply = await mcpPost(
      mounted.session.url,
      toolCall(
        2,
        'page_open',
        { url: 'x'.repeat(CODEX_BRIDGE_BODY_LIMIT) },
        callMeta(THREAD, TURN, CALL),
      ),
      { token: mounted.session.token },
    );
    expect(reply.status).toBe(413);
    expect(mounted.port.calls).toEqual([]);
  });

  it('不是 POST、不是 JSON 的请求不进协议处理', async () => {
    const mounted = await mount(newBridge(), 's1');
    const { url, token } = mounted.session;
    expect((await mcpPost(url, '', { token, method: 'GET' })).status).toBe(405);
    expect((await mcpPost(url, '{', { token })).status).toBe(400);
  });
});

describe('路由', () => {
  it('两条会话各连各的路径，互不串', async () => {
    const bridge = newBridge();
    const first = await mount(bridge, 's1', { thread: 'thread-1' });
    const second = await mount(bridge, 's2', { thread: 'thread-2' });
    expect(first.session.url).not.toBe(second.session.url);
    expect(first.session.token).not.toBe(second.session.token);
    await call(second, callMeta('thread-2', TURN, 'call-2'));
    expect(first.port.calls).toEqual([]);
    expect(second.port.calls.map((one) => one.callId)).toEqual(['call-2']);
    // 拿第一条会话的令牌去连第二条的路径：不放行。
    const crossed = await mcpPost(
      second.session.url,
      toolCall(3, 'page_open', {}, callMeta('thread-2', TURN, 'call-3')),
      { token: first.session.token },
    );
    expect(crossed.status).toBe(401);
  });

  it('换了一轮：调用落到新一轮的端口', async () => {
    const mounted = await mount(newBridge(), 's1');
    await call(mounted);
    const next = fakeToolsPort([PAGE]);
    mounted.session.turn(next, [PAGE]);
    mounted.turn = 'turn-2';
    await call(mounted, callMeta(THREAD, 'turn-2', 'call-2'));
    expect(mounted.port.calls.map((one) => one.callId)).toEqual([CALL]);
    expect(next.calls.map((one) => one.callId)).toEqual(['call-2']);
  });

  it('同一条会话再登记：地址与令牌不变；注销后再登记换新的', async () => {
    const bridge = newBridge();
    const first = await bridge.register('s1');
    const again = await bridge.register('s1');
    expect([again.url, again.token]).toEqual([first.url, first.token]);
    bridge.release('s1');
    const renewed = await bridge.register('s1');
    expect(renewed.url).not.toBe(first.url);
    expect(renewed.token).not.toBe(first.token);
  });

  it('只绑本机回环地址，路径段与令牌各自随机且够长', async () => {
    const session = await newBridge().register('s1');
    const url = new URL(session.url);
    expect(url.hostname).toBe('127.0.0.1');
    expect(Buffer.from(url.pathname.slice(1), 'base64url')).toHaveLength(32);
    expect(Buffer.from(session.token, 'base64url')).toHaveLength(32);
    expect(url.pathname).not.toContain(session.token);
  });
});

describe('撤回与收场', () => {
  /** 一次迟迟不结算的调用：交回端口收到的取消信号。 */
  async function hanging(bridge: CodexToolBridge) {
    let settle!: (result: ProviderToolResult) => void;
    const mounted = await mount(bridge, 's1', {
      answer: () =>
        new Promise<ProviderToolResult>((resolve) => {
          settle = resolve;
        }),
    });
    const pending = mcpSend(
      mounted.session.url,
      toolCall(2, 'page_open', {}, callMeta(THREAD, TURN, CALL)),
      { token: mounted.session.token },
    );
    pending.reply.catch(() => undefined);
    await vi.waitFor(() => expect(mounted.port.calls).toHaveLength(1));
    return { mounted, pending, signal: mounted.port.calls[0]!.signal, settle: () => settle };
  }

  it('客户端断开连接：这次调用的取消信号中止', async () => {
    const { pending, signal } = await hanging(newBridge());
    expect(signal.aborted).toBe(false);
    pending.destroy();
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
  });

  it('客户端发来撤回通知：对上请求标识的那次调用中止', async () => {
    const { mounted, signal } = await hanging(newBridge());
    const { url, token } = mounted.session;
    const cancelled = (requestId: number) =>
      mcpPost(
        url,
        { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } },
        { token },
      );
    await cancelled(99);
    expect(signal.aborted).toBe(false);
    await cancelled(2);
    expect(signal.aborted).toBe(true);
  });

  it('注销时在途的调用中止', async () => {
    const bridge = newBridge();
    const { signal } = await hanging(bridge);
    bridge.release('s1');
    expect(signal.aborted).toBe(true);
  });

  it('中止一条会话的在途调用：信号中止、请求得到结算，另一条会话不受影响，随后的调用照常', async () => {
    const bridge = newBridge();
    // 端口的约定：取消不拒绝，信号中止时交回一份错误结果。
    const untilAborted = (one: FakePortCall) =>
      new Promise<ProviderToolResult>((resolve) => {
        one.signal.addEventListener('abort', () =>
          resolve({ content: [{ type: 'text', text: portText(one) }], isError: true }),
        );
      });
    const first = await mount(bridge, 's1', { thread: 'thread-1', answer: untilAborted });
    const second = await mount(bridge, 's2', { thread: 'thread-2', answer: untilAborted });
    const mine = call(first, callMeta('thread-1', TURN, 'call-1'));
    const theirs = call(second, callMeta('thread-2', TURN, 'call-2'));
    theirs.catch(() => undefined);
    await vi.waitFor(() => {
      expect(first.port.calls).toHaveLength(1);
      expect(second.port.calls).toHaveLength(1);
    });

    first.session.abortCalls();
    expect(first.port.calls[0]!.signal.aborted).toBe(true);
    expect((await mine).json).toMatchObject({ id: 2, result: { isError: true } });
    expect(second.port.calls[0]!.signal.aborted).toBe(false);

    // 登记还在：同一会话的下一次调用照常执行。
    const next = fakeToolsPort([PAGE]);
    first.session.turn(next, [PAGE]);
    const reply = await call(first, callMeta('thread-1', TURN, 'call-3'), 3);
    expect(reply.json).toMatchObject({ id: 3, result: { isError: false } });
    expect(next.calls[0]!.signal.aborted).toBe(false);
  });

  it('收场：在途调用中止，监听关闭，之后不再接受登记', async () => {
    const bridge = newBridge();
    const { mounted, signal } = await hanging(bridge);
    await bridge.dispose();
    expect(signal.aborted).toBe(true);
    await expect(call(mounted)).rejects.toThrow();
    await expect(bridge.register('s2')).rejects.toThrow();
  });

  it('没有会话登记过就不监听，收场也不出错', async () => {
    const bridge = newBridge();
    expect(bridge.listening).toBe(false);
    await bridge.register('s1');
    expect(bridge.listening).toBe(true);
    await bridge.dispose();
    expect(bridge.listening).toBe(false);
    await new CodexToolBridge().dispose();
  });
});
