/**
 * Codex 引擎会话挂上本机工具桥（`codex-thread.ts` 接 `codex-tool-bridge.ts`）。假 app-server 验证发出
 * 的线程参数与进程环境；它不会真去连桥，所以连桥这一步由用例自己用 HTTP 客户端按真实程序的请求
 * 形状去做——地址与令牌就取自发给假 app-server 的线程配置。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  ProviderEvent,
  ProviderResult,
  ProviderToolDescriptor,
  ProviderToolResult,
  ProviderToolsPort,
  ProviderTurn,
} from '@/ports.js';
import { CodexHosts } from '@/providers/codex-thread.js';
import { CodexToolBridge } from '@/providers/codex-tool-bridge.js';
import { TOOL_BRIDGE_SERVER } from '@/providers/tool-bridge.js';
import {
  fakeAppServer,
  type FakeAppServer,
  type FakeAppServerScript,
} from '@test/fixtures/engine/fake-codex-app-server.js';
import { fakeToolsPort } from '@test/fixtures/engine/fake-tools-port.js';
import { callMeta, mcpPost, toolCall } from '@test/fixtures/engine/mcp-http-client.js';

const PAGE: ProviderToolDescriptor = {
  name: 'page_open',
  description: '打开一个页面',
  inputSchema: { type: 'object', properties: { url: { type: 'string' } } },
  kind: 'fetch',
  presentation: { title: '打开页面', tone: 'blue', icon: 'globe' },
};
const NOTE: ProviderToolDescriptor = {
  name: 'note_add',
  description: '记一条笔记',
  inputSchema: { type: 'object', properties: {} },
};

interface Line {
  readonly key: string;
  readonly tools?: ProviderToolsPort;
  readonly access?: ProviderTurn['access'];
  readonly sessionId?: string;
}

interface Said {
  readonly events: ProviderEvent[];
  readonly controller: AbortController;
  readonly result: Promise<ProviderResult>;
}

const bridges: CodexToolBridge[] = [];

afterEach(async () => {
  await Promise.all(bridges.splice(0).map((bridge) => bridge.dispose()));
});

function rig(
  script: FakeAppServerScript = {},
  options: {
    readonly env?: Record<string, string>;
    readonly bridge?: boolean;
    readonly requestTimeoutMs?: number;
  } = {},
) {
  const server = fakeAppServer(script);
  const bridge = new CodexToolBridge();
  bridges.push(bridge);
  const hosts = new CodexHosts({
    supervisor: server,
    env: options.env ?? {},
    ...(options.bridge === false ? {} : { toolBridge: bridge }),
    ...(options.requestTimeoutMs === undefined
      ? {}
      : { requestTimeoutMs: options.requestTimeoutMs }),
  });
  return { server, bridge, hosts };
}

function say(hosts: CodexHosts, line: Line): Said {
  const events: ProviderEvent[] = [];
  const controller = new AbortController();
  const turn: ProviderTurn = {
    profile: {
      id: 'engine:codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      enabled: true,
      effort: 'low',
    },
    cwd: '/ws/a',
    prompt: 'go',
    sessionKey: line.key,
    access: line.access ?? { level: 'workspace-write' },
    signal: controller.signal,
    ...(line.sessionId === undefined ? {} : { sessionId: line.sessionId }),
    ...(line.tools === undefined ? {} : { tools: line.tools }),
    async emit(event) {
      events.push(event);
    },
  };
  return { events, controller, result: hosts.run(turn) };
}

interface Mount {
  readonly url: string;
  readonly token: string;
}

function configsOf(server: FakeAppServer, method: string): Record<string, unknown>[] {
  return server
    .requestsOf(method)
    .map((request) => request.params?.config as Record<string, unknown>);
}

/** 线程配置里工具服务的地址与令牌（没挂即 `undefined`）。 */
function mountOf(config: Record<string, unknown> | undefined): Mount | undefined {
  const servers = config?.mcp_servers as Record<string, Record<string, unknown>> | undefined;
  const entry = servers?.[TOOL_BRIDGE_SERVER];
  if (entry === undefined) {
    return undefined;
  }
  const header = (entry.http_headers as { authorization: string }).authorization;
  return { url: String(entry.url), token: header.replace(/^Bearer /u, '') };
}

async function turnsStarted(server: FakeAppServer, count: number) {
  await vi.waitFor(() =>
    expect(server.processes.flatMap((process) => process.turns)).toHaveLength(count),
  );
  return server.processes.flatMap((process) => process.turns).at(-1)!;
}

function invoke(mount: Mount, threadId: string, turnId: string, callId: string, id = 2) {
  return mcpPost(
    mount.url,
    toolCall(id, 'page_open', { url: 'u' }, callMeta(threadId, turnId, callId)),
    {
      token: mount.token,
    },
  );
}

function finish(server: FakeAppServer, turn: { threadId: string; turnId: string }): void {
  server.processes.at(-1)!.complete(turn.threadId, turn.turnId);
}

describe('线程配置与环境', () => {
  it('有端口且工具表非空：线程配置带工具服务，真实客户端按它连得上并列得出工具', async () => {
    const { server, hosts } = rig();
    const said = say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) });
    expect((await said.result).status).toBe('completed');
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    expect(new URL(mount.url).hostname).toBe('127.0.0.1');
    const listed = await mcpPost(
      mount.url,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { token: mount.token },
    );
    expect(listed.json?.result).toMatchObject({ tools: [{ name: 'page_open' }] });
  });

  it.each([
    ['没有端口', undefined],
    ['工具表为空', fakeToolsPort([])],
    ['取清单被拒', fakeToolsPort(() => Promise.reject(new Error('assembly failed')))],
  ])('%s：这一轮不挂工具服务，照常进行，电脑操作照样关', async (_name, tools) => {
    const { server, hosts, bridge } = rig();
    const said = say(hosts, { key: 's1', ...(tools === undefined ? {} : { tools }) });
    expect((await said.result).status).toBe('completed');
    const config = configsOf(server, 'thread/start')[0]!;
    expect(mountOf(config)).toBeUndefined();
    expect(config.plugins).toEqual({ 'unified-computer-use@openai-bundled': { enabled: false } });
    expect(bridge.listening).toBe(false);
  });

  it('运行时没有工具桥：有端口也不挂', async () => {
    const { server, hosts } = rig({}, { bridge: false });
    const said = say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) });
    expect((await said.result).status).toBe('completed');
    expect(mountOf(configsOf(server, 'thread/start')[0])).toBeUndefined();
  });

  it('工具桥已收场：这一轮不挂，照常进行', async () => {
    const { server, hosts, bridge } = rig();
    await bridge.dispose();
    const said = say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) });
    expect((await said.result).status).toBe('completed');
    expect(mountOf(configsOf(server, 'thread/start')[0])).toBeUndefined();
  });

  it('常驻进程的环境含大小写两个免代理键，用户原值保留', async () => {
    const { server, hosts } = rig({}, { env: { NO_PROXY: 'corp.internal', HOME: '/home/u' } });
    await say(hosts, { key: 's1' }).result;
    const env = server.processes[0]!.launch.env;
    expect(env.NO_PROXY).toBe('corp.internal,127.0.0.1,localhost');
    expect(env.no_proxy).toBe('corp.internal,127.0.0.1,localhost');
    expect(env.HOME).toBe('/home/u');
  });

  it('同一条会话连续两轮：线程配置不变，不退订、不重连', async () => {
    const { server, hosts } = rig();
    await say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) }).result;
    await say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) }).result;
    expect(server.requestsOf('thread/start')).toHaveLength(1);
    expect(server.requestsOf('thread/unsubscribe')).toHaveLength(0);
    expect(server.requestsOf('thread/resume')).toHaveLength(0);
    expect(server.requestsOf('turn/start')).toHaveLength(2);
  });

  it('续接带的是同一份配置：档位变了退订后续接，工具服务的地址与令牌不变', async () => {
    const { server, hosts } = rig();
    const { sessionId } = await say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) }).result;
    await say(hosts, {
      key: 's1',
      sessionId: sessionId!,
      tools: fakeToolsPort([PAGE]),
      access: { level: 'read-only' },
    }).result;
    expect(server.requestsOf('thread/unsubscribe')).toHaveLength(1);
    const started = configsOf(server, 'thread/start')[0]!;
    const resumed = configsOf(server, 'thread/resume')[0]!;
    expect(mountOf(started)).toBeDefined();
    expect(resumed).toEqual(started);
  });

  it('工具集变了：退订后续接，让程序重新列一次工具', async () => {
    const { server, hosts } = rig();
    const { sessionId } = await say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) }).result;
    await say(hosts, { key: 's1', sessionId: sessionId!, tools: fakeToolsPort([PAGE, NOTE]) })
      .result;
    expect(server.requestsOf('thread/unsubscribe')).toHaveLength(1);
    expect(server.requestsOf('thread/resume')).toHaveLength(1);
    const mount = mountOf(configsOf(server, 'thread/resume')[0])!;
    const listed = await mcpPost(
      mount.url,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { token: mount.token },
    );
    const names = (listed.json?.result as { tools: { name: string }[] }).tools.map(
      (tool) => tool.name,
    );
    expect(names).toEqual(['page_open', 'note_add']);
  });
});

describe('调用落到当前这一轮', () => {
  it('在跑的那一轮：端口收到调用，调用标识与工具事件的标识相同，事件带展示信息', async () => {
    const { server, hosts } = rig({ hold: true });
    const port = fakeToolsPort([PAGE]);
    const said = say(hosts, { key: 's1', tools: port });
    const turn = await turnsStarted(server, 1);
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    const callId = 'exec-36e37e07';
    const item = { type: 'mcpToolCall', id: callId, server: TOOL_BRIDGE_SERVER, tool: 'page_open' };
    const process = server.processes[0]!;
    process.notify('item/started', {
      ...turn,
      item: { ...item, status: 'inProgress', arguments: { url: 'u' } },
    });
    const reply = await invoke(mount, turn.threadId, turn.turnId, callId);
    expect(reply.json).toMatchObject({ result: { isError: false } });
    expect(port.calls.map((one) => one.callId)).toEqual([callId]);
    finish(server, turn);
    await said.result;
    const started = said.events.find((event) => event.kind === 'tool' && event.phase === 'start');
    expect(started).toMatchObject({
      callId,
      name: 'page_open',
      toolKind: 'fetch',
      presentation: PAGE.presentation,
    });
  });

  it('同一条会话换了一轮：调用落到新一轮的端口，上一轮的轮次标识不再放行', async () => {
    const { server, hosts } = rig({ hold: true });
    const first = fakeToolsPort([PAGE]);
    const one = say(hosts, { key: 's1', tools: first });
    const turn1 = await turnsStarted(server, 1);
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    await invoke(mount, turn1.threadId, turn1.turnId, 'call-1');
    finish(server, turn1);
    await one.result;

    const second = fakeToolsPort([PAGE]);
    const two = say(hosts, { key: 's1', tools: second });
    const turn2 = await turnsStarted(server, 2);
    await invoke(mount, turn2.threadId, turn2.turnId, 'call-2');
    const late = await invoke(mount, turn1.threadId, turn1.turnId, 'call-late');
    expect(late.json).toMatchObject({ error: { code: -32600 } });
    finish(server, turn2);
    await two.result;
    expect(first.calls.map((call) => call.callId)).toEqual(['call-1']);
    expect(second.calls.map((call) => call.callId)).toEqual(['call-2']);
  });

  it('轮次结束之后的调用不执行', async () => {
    const { server, hosts } = rig({ hold: true });
    const port = fakeToolsPort([PAGE]);
    const said = say(hosts, { key: 's1', tools: port });
    const turn = await turnsStarted(server, 1);
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    finish(server, turn);
    await said.result;
    const reply = await invoke(mount, turn.threadId, turn.turnId, 'call-after');
    expect(reply.json).toMatchObject({ error: { code: -32600 } });
    expect(port.calls).toEqual([]);
  });

  it('一轮正常结束时调用仍在途：那次调用的信号中止并得到结算，工具事件按取消收场，下一轮照常', async () => {
    const { server, hosts } = rig({ hold: true });
    // 端口的约定：取消不拒绝，信号中止时交回一份错误结果。
    const port = fakeToolsPort(
      [PAGE],
      (call) =>
        new Promise<ProviderToolResult>((resolve) => {
          call.signal.addEventListener('abort', () => resolve({ content: [], isError: true }));
        }),
    );
    const said = say(hosts, { key: 's1', tools: port });
    const turn = await turnsStarted(server, 1);
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    const callId = 'exec-still-open';
    server.processes[0]!.notify('item/started', {
      ...turn,
      item: {
        type: 'mcpToolCall',
        id: callId,
        server: TOOL_BRIDGE_SERVER,
        tool: 'page_open',
        status: 'inProgress',
        arguments: { url: 'u' },
      },
    });
    const reply = invoke(mount, turn.threadId, turn.turnId, callId);
    await vi.waitFor(() => expect(port.calls).toHaveLength(1));
    expect(port.calls[0]!.signal.aborted).toBe(false);

    finish(server, turn);
    expect(await said.result).toMatchObject({ status: 'completed' });
    expect(port.calls[0]!.signal.aborted).toBe(true);
    expect((await reply).json).toMatchObject({ result: { isError: true } });
    expect(said.events.filter((event) => event.kind === 'tool' && event.phase === 'end')).toEqual([
      { kind: 'tool', phase: 'end', callId, status: 'cancelled', output: '' },
    ]);

    const next = fakeToolsPort([PAGE]);
    const again = say(hosts, { key: 's1', tools: next });
    const turn2 = await turnsStarted(server, 2);
    const fresh = await invoke(mount, turn2.threadId, turn2.turnId, 'exec-next');
    expect(fresh.json).toMatchObject({ result: { isError: false } });
    expect(next.calls[0]!.signal.aborted).toBe(false);
    finish(server, turn2);
    await again.result;
  });

  /**
   * 一轮里两条调用：桥接工具经桥调到端口（端口交回 `answer`）后程序报它失败完成，另一条是别的服务上
   * 的失败调用。交回给程序的应答与两行的结束帧。
   */
  async function failedCalls(answer: ProviderToolResult) {
    const { server, hosts } = rig({ hold: true });
    const said = say(hosts, { key: 's1', tools: fakeToolsPort([PAGE], () => answer) });
    const turn = await turnsStarted(server, 1);
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    const process = server.processes[0]!;
    const items = [
      { type: 'mcpToolCall', id: 'exec-bridged', server: TOOL_BRIDGE_SERVER, tool: 'page_open' },
      { type: 'mcpToolCall', id: 'exec-other', server: 'other_server', tool: 'page_open' },
    ];
    for (const item of items) {
      process.notify('item/started', { ...turn, item: { ...item, status: 'inProgress' } });
    }
    const reply = await invoke(mount, turn.threadId, turn.turnId, 'exec-bridged');
    for (const item of items) {
      const result = { content: [{ type: 'text', text: `reported:${item.id}` }] };
      process.notify('item/completed', { ...turn, item: { ...item, status: 'failed', result } });
    }
    finish(server, turn);
    await said.result;
    const ends = said.events.filter((event) => event.kind === 'tool' && event.phase === 'end');
    return { reply: reply.json, ends };
  }

  it('端口按取消结算的桥接工具：这一行按取消收场；程序收到的应答仍是带正文的错误结果；别的服务上的失败照旧', async () => {
    const content = [{ type: 'text' as const, text: 'cancelled-by-user' }];
    const { reply, ends } = await failedCalls({ content, isError: true, cancelled: true });
    expect(reply).toEqual({ jsonrpc: '2.0', id: 2, result: { content, isError: true } });
    expect(ends).toEqual([
      { kind: 'tool', phase: 'end', callId: 'exec-bridged', status: 'cancelled', output: '' },
      expect.objectContaining({ callId: 'exec-other', status: 'error' }),
    ]);
  });

  it('端口按失败结算的桥接工具：这一行照旧按失败收场，带程序报的正文', async () => {
    const { ends } = await failedCalls({ content: [], isError: true });
    expect(ends).toEqual([
      expect.objectContaining({
        callId: 'exec-bridged',
        status: 'error',
        output: 'reported:exec-bridged',
      }),
      expect.objectContaining({ callId: 'exec-other', status: 'error' }),
    ]);
  });

  it('两条会话各挂各的：拿一条的调用去另一条的路径不执行', async () => {
    const { server, hosts } = rig({ hold: true });
    const ports = [fakeToolsPort([PAGE]), fakeToolsPort([PAGE])];
    const one = say(hosts, { key: 's1', tools: ports[0]! });
    const turn1 = await turnsStarted(server, 1);
    const two = say(hosts, { key: 's2', tools: ports[1]! });
    const turn2 = await turnsStarted(server, 2);
    const [mount1, mount2] = configsOf(server, 'thread/start').map((config) => mountOf(config)!);
    expect(mount1!.url).not.toBe(mount2!.url);
    await invoke(mount2!, turn2.threadId, turn2.turnId, 'call-2');
    const crossed = await invoke(mount2!, turn1.threadId, turn1.turnId, 'call-x');
    expect(crossed.json).toMatchObject({ error: { code: -32600 } });
    expect(ports[0]!.calls).toEqual([]);
    expect(ports[1]!.calls.map((call) => call.callId)).toEqual(['call-2']);
    finish(server, turn1);
    finish(server, turn2);
    await Promise.all([one.result, two.result]);
  });
});

describe('注销', () => {
  it('这一轮不再挂：上一轮的地址回 401', async () => {
    const { server, hosts } = rig();
    await say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) }).result;
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    await say(hosts, { key: 's1' }).result;
    const reply = await mcpPost(
      mount.url,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { token: mount.token },
    );
    expect(reply.status).toBe(401);
  });

  it('所在的一代退役：地址回 401，下一轮重新登记', async () => {
    const { server, hosts } = rig({ hold: true });
    const said = say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) });
    await turnsStarted(server, 1);
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    server.processes[0]!.exit(1);
    expect((await said.result).status).toBe('failed');
    const reply = await mcpPost(
      mount.url,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { token: mount.token },
    );
    expect(reply.status).toBe(401);
  });

  it('线程没建成：登记不留着', async () => {
    const { server, hosts } = rig({
      onRequest(process, message) {
        if (message.method !== 'thread/start') {
          return false;
        }
        process.raw(JSON.stringify({ id: message.id, error: { code: -32600, message: 'bad' } }));
        return true;
      },
    });
    const said = say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) });
    expect((await said.result).status).toBe('failed');
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    const reply = await mcpPost(
      mount.url,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { token: mount.token },
    );
    expect(reply.status).toBe(401);
  });

  it('宿主收场不替运行时关工具桥，但各会话的登记都注销', async () => {
    const { server, hosts, bridge } = rig();
    await say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) }).result;
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    await hosts.dispose();
    expect(bridge.listening).toBe(true);
    const reply = await mcpPost(
      mount.url,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { token: mount.token },
    );
    expect(reply.status).toBe(401);
  });
});

describe('令牌不外泄', () => {
  function secretsOf(server: FakeAppServer): string[] {
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    return [mount.token, new URL(mount.url).pathname.slice(1)];
  }

  function leaked(said: Said, result: ProviderResult, secrets: readonly string[]): string[] {
    const text = JSON.stringify([result, said.events]);
    return secrets.filter((secret) => text.includes(secret));
  }

  it('建线程被程序拒绝：失败详情与事件里没有令牌与路径段', async () => {
    const { server, hosts } = rig({
      onRequest(process, message) {
        if (message.method !== 'thread/start') {
          return false;
        }
        process.launch.stderr(new TextEncoder().encode('failed to load configuration\n'));
        process.raw(JSON.stringify({ id: message.id, error: { code: -32600, message: 'bad' } }));
        return true;
      },
    });
    const said = say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) });
    const result = await said.result;
    expect(result.status).toBe('failed');
    expect(leaked(said, result, secretsOf(server))).toEqual([]);
  });

  it('程序自己的错误文字带着完整地址：进失败详情与观察事件之前路径段已打码，端口照留', async () => {
    const { server, hosts } = rig({ hold: true });
    const said = say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) });
    const turn = await turnsStarted(server, 1);
    const mount = mountOf(configsOf(server, 'thread/start')[0])!;
    const origin = `${new URL(mount.url).origin}/`;
    const process = server.processes[0]!;
    process.notify('mcpServer/startupStatus/updated', {
      threadId: turn.threadId,
      name: TOOL_BRIDGE_SERVER,
      status: 'failed',
      error: `connect failed: ${mount.url}`,
    });
    process.launch.stderr(new TextEncoder().encode(`transport closed: ${mount.url}\n`));
    process.exit(1);
    const result = await said.result;
    const observed = JSON.stringify(said.events.filter((event) => event.kind === 'observation'));

    expect(result.status).toBe('failed');
    expect(leaked(said, result, secretsOf(server))).toEqual([]);
    // 打码的是路径段：两处都还认得出是哪个本机端口。
    expect(result.error).toContain(origin);
    expect(observed).toContain(origin);
  });

  it('建线程超时：失败详情与事件里没有令牌与路径段', async () => {
    const { server, hosts } = rig({ silent: ['thread/start'] }, { requestTimeoutMs: 20 });
    const said = say(hosts, { key: 's1', tools: fakeToolsPort([PAGE]) });
    const result = await said.result;
    expect(result.status).toBe('failed');
    expect(leaked(said, result, secretsOf(server))).toEqual([]);
  });
});
