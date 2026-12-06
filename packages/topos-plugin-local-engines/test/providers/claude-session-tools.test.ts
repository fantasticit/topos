/**
 * 会话引擎工具桥的 Claude 传输：轮次带工具端口时，引擎会话把进程内工具服务挂给 Claude Code。
 *
 * 真实的 Claude Agent SDK 跑在线协议层的假进程上（`fake-claude-cli.ts`）：假进程像真实程序那样经
 * 控制请求 `mcp_message` 向进程内服务发 `tools/call`（形状取自真实一轮的线上记录，见
 * `research/session-tools-interface.md`「Claude 传输」），所以「SDK 怎么把选项拼成启动参数、怎么
 * 把控制请求递给服务实例」是 SDK 自己的行为。**模型决定调用**这一步不在这里（假进程替它发起）。
 */
import { tmpdir } from 'node:os';

import { describe, expect, it, vi } from 'vitest';

import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import type {
  ProviderEvent,
  ProviderToolDescriptor,
  ProviderToolResult,
  ProviderTurn,
} from '@/ports.js';
import { createClaudeAdapter } from '@/providers/claude.js';
import { claudeBridgedName, TOOL_BRIDGE_SERVER } from '@/providers/tool-bridge.js';
import {
  fakeClaudeCli,
  flagValue,
  replyTurn,
  resultMessage,
  type FakeCliProcess,
} from '@test/fixtures/engine/fake-claude-cli.js';
import { fakePermissionPort } from '@test/fixtures/engine/fake-permission-port.js';
import { fakeToolsPort, portText } from '@test/fixtures/engine/fake-tools-port.js';

const SESSION = '0b6c9f1e-1111-4222-8333-944455556666';
const claude = externalEngineOf('claude-cli')!;
const PAGE: ProviderToolDescriptor = {
  name: 'page_open',
  description: '打开一个页面',
  inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  kind: 'fetch',
  presentation: { title: '打开页面', tone: 'blue', icon: 'globe' },
};
const NOTE: ProviderToolDescriptor = {
  name: 'note_add',
  description: '记一条笔记',
  inputSchema: { type: 'object', properties: {} },
};

function engineTurn(
  overrides: Partial<ProviderTurn> = {},
): ProviderTurn & { readonly events: ProviderEvent[] } {
  const events: ProviderEvent[] = [];
  return {
    profile: engineProfile(claude, 'claude-opus-4-8'),
    cwd: tmpdir(),
    prompt: '下一句',
    sessionKey: 'task-1',
    signal: new AbortController().signal,
    access: { level: 'workspace-write' },
    emit: async (event) => {
      events.push(event);
    },
    events,
    ...overrides,
  };
}

const answering = () => fakeClaudeCli({ onUser: (process) => replyTurn(process, SESSION, '好') });

const sessionLaunches = (cli: ReturnType<typeof fakeClaudeCli>) =>
  cli.launches.filter((launch) => launch.args.includes('--input-format'));

/** SDK 在初始化请求里向程序报的进程内服务名。 */
function announcedServers(process: FakeCliProcess): unknown {
  return process.controls.find((request) => request.subtype === 'initialize')?.sdkMcpServers;
}

/** 假进程替模型发起一次桥接工具调用：工具块 → 经控制请求调进程内服务 → 结果块 → 终态。 */
async function callBridged(process: FakeCliProcess, toolUseId: string, tool: string) {
  const name = claudeBridgedName(tool);
  const input = { url: 'http://127.0.0.1:8080/' };
  process.send({
    type: 'assistant',
    message: {
      id: `msg-${toolUseId}`,
      role: 'assistant',
      content: [{ type: 'tool_use', id: toolUseId, name, input }],
    },
    parent_tool_use_id: null,
    session_id: SESSION,
  });
  const answer = await process.request(`mcp-${toolUseId}`, {
    subtype: 'mcp_message',
    server_name: TOOL_BRIDGE_SERVER,
    message: {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: tool,
        arguments: input,
        _meta: { 'claudecode/toolUseId': toolUseId, progressToken: 2 },
      },
    },
  });
  const reply = (
    answer.response as { mcp_response: { result: { content: unknown; isError?: boolean } } }
  ).mcp_response;
  process.send({
    type: 'user',
    message: {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: toolUseId,
          content: reply.result.content,
          is_error: reply.result.isError === true,
        },
      ],
    },
    parent_tool_use_id: null,
    session_id: SESSION,
  });
  process.send(resultMessage(SESSION, 'success'));
  return reply;
}

const toolStarts = (events: readonly ProviderEvent[]) =>
  events.filter((event) => event.kind === 'tool' && event.phase === 'start');

describe('Claude Code 引擎会话：挂不挂进程内工具服务', () => {
  it('轮次带两件工具的端口：挂本服务、两件工具逐件放行，用户自己配的服务照常加载', async () => {
    const cli = answering();
    const adapter = createClaudeAdapter(cli, {});
    const result = await adapter.run(engineTurn({ tools: fakeToolsPort([PAGE, NOTE]) }));
    await adapter.dispose?.();
    expect(result.status).toBe('completed');
    const [launch] = sessionLaunches(cli);
    expect(flagValue(launch!.args, '--allowedTools')?.split(',')).toEqual([
      claudeBridgedName('page_open'),
      claudeBridgedName('note_add'),
    ]);
    // X4：不再以 strict 模式屏蔽用户全局与项目里的 MCP 配置，工具桥与之并存。
    expect(launch!.args).not.toContain('--strict-mcp-config');
    expect(announcedServers(cli.processes[0]!)).toEqual([TOOL_BRIDGE_SERVER]);
  });

  const absent: [string, Partial<ProviderTurn>][] = [
    ['不带端口', {}],
    ['端口的工具表为空', { tools: fakeToolsPort([]) }],
    [
      '平台装配失败（端口拒绝）',
      { tools: fakeToolsPort(() => Promise.reject(new Error('assembly failed'))) },
    ],
  ];
  for (const [title, overrides] of absent) {
    it(`${title}：不挂服务、不放行、不收紧服务来源，这一轮照常完成`, async () => {
      const cli = answering();
      const adapter = createClaudeAdapter(cli, {});
      const result = await adapter.run(engineTurn(overrides));
      await adapter.dispose?.();
      expect(result.status).toBe('completed');
      const [launch] = sessionLaunches(cli);
      expect(flagValue(launch!.args, '--allowedTools')).toBeUndefined();
      expect(launch!.args).not.toContain('--strict-mcp-config');
      expect(flagValue(launch!.args, '--mcp-config')).toBeUndefined();
      expect(announcedServers(cli.processes[0]!)).toBeUndefined();
    });
  }

  it('工具集没变：下一轮沿用同一个进程；工具集变了：带 resume 换一个进程并按新工具集放行', async () => {
    const cli = answering();
    const adapter = createClaudeAdapter(cli, {});
    await adapter.run(engineTurn({ tools: fakeToolsPort([PAGE]) }));
    await adapter.run(engineTurn({ sessionId: SESSION, tools: fakeToolsPort([PAGE]) }));
    expect(sessionLaunches(cli)).toHaveLength(1);
    await adapter.run(engineTurn({ sessionId: SESSION, tools: fakeToolsPort([PAGE, NOTE]) }));
    await adapter.run(engineTurn({ sessionId: SESSION }));
    await adapter.dispose?.();
    const launches = sessionLaunches(cli);
    expect(launches).toHaveLength(3);
    expect(flagValue(launches[1]!.args, '--resume')).toBe(SESSION);
    expect(flagValue(launches[1]!.args, '--allowedTools')?.split(',')).toEqual([
      claudeBridgedName('page_open'),
      claudeBridgedName('note_add'),
    ]);
    expect(flagValue(launches[2]!.args, '--allowedTools')).toBeUndefined();
    expect(cli.processes[0]!.exited).toBe(true);
  });
});

describe('Claude Code 引擎会话：程序调用桥接工具', () => {
  it('调用到达这一轮的端口；工具行只有一条，用工具自己的名字与展示信息，标识与端口收到的相同', async () => {
    const replies: unknown[] = [];
    const cli = fakeClaudeCli({
      onUser: (process) =>
        void callBridged(process, 'toolu_A', 'page_open').then((r) => replies.push(r)),
    });
    const port = fakeToolsPort([PAGE, NOTE]);
    const adapter = createClaudeAdapter(cli, {});
    const turn = engineTurn({ tools: port });
    const result = await adapter.run(turn);
    await adapter.dispose?.();
    expect(result.status).toBe('completed');
    expect(port.calls).toHaveLength(1);
    expect(port.calls[0]!.name).toBe('page_open');
    expect(port.calls[0]!.input).toEqual({ url: 'http://127.0.0.1:8080/' });
    expect(replies).toEqual([
      {
        jsonrpc: '2.0',
        id: 2,
        result: { content: [{ type: 'text', text: portText(port.calls[0]!) }], isError: false },
      },
    ]);
    const starts = toolStarts(turn.events);
    expect(starts).toHaveLength(1);
    expect(starts[0]).toMatchObject({
      callId: port.calls[0]!.callId,
      name: 'page_open',
      toolKind: 'fetch',
      presentation: PAGE.presentation,
    });
    expect(port.calls[0]!.callId).toBe('toolu_A');
  });

  it('常驻会话换了一轮：同一个进程里的调用落到新一轮的端口', async () => {
    const cli = fakeClaudeCli({
      onUser: (process) =>
        void callBridged(process, `toolu_${String(process.userMessages.length)}`, 'page_open'),
    });
    const first = fakeToolsPort([PAGE]);
    const second = fakeToolsPort([PAGE]);
    const adapter = createClaudeAdapter(cli, {});
    await adapter.run(engineTurn({ tools: first }));
    await adapter.run(engineTurn({ sessionId: SESSION, tools: second }));
    await adapter.dispose?.();
    expect(sessionLaunches(cli)).toHaveLength(1);
    expect(first.calls.map((call) => call.callId)).toEqual(['toolu_1']);
    expect(second.calls.map((call) => call.callId)).toEqual(['toolu_2']);
  });

  it('程序撤回调用（中断时的取消通知）：端口那次调用的取消信号中止', async () => {
    const cli = fakeClaudeCli({
      onUser: (process) => void callBridged(process, 'toolu_A', 'page_open'),
      onControl: (process, request) => {
        if (request.subtype === 'interrupt') {
          void process.request('mcp-cancel', {
            subtype: 'mcp_message',
            server_name: TOOL_BRIDGE_SERVER,
            message: {
              jsonrpc: '2.0',
              method: 'notifications/cancelled',
              params: { requestId: 2 },
            },
          });
          queueMicrotask(() => process.send(resultMessage(SESSION, 'error_during_execution')));
        }
        return undefined;
      },
    });
    const port = fakeToolsPort([PAGE], () => new Promise(() => undefined));
    const controller = new AbortController();
    const adapter = createClaudeAdapter(cli, {});
    const running = adapter.run(engineTurn({ tools: port, signal: controller.signal }));
    await vi.waitFor(() => expect(port.calls).toHaveLength(1));
    expect(port.calls[0]!.signal.aborted).toBe(false);
    controller.abort();
    expect((await running).status).toBe('cancelled');
    await vi.waitFor(() => expect(port.calls[0]!.signal.aborted).toBe(true));
    await adapter.dispose?.();
  });

  it('调用停着时用户停止：桥接工具行按取消收场，不采用程序在中断时合成的失败结果；程序自带的工具照旧', async () => {
    const synthesized = 'synthesized-on-interrupt';
    const toolResult = (id: string) => ({
      type: 'tool_result',
      tool_use_id: id,
      is_error: true,
      content: synthesized,
    });
    const cli = fakeClaudeCli({
      onUser: (process) => {
        process.send({
          type: 'assistant',
          message: {
            id: 'msg-own',
            role: 'assistant',
            content: [{ type: 'tool_use', id: 'toolu_B', name: 'Bash', input: { command: 'pwd' } }],
          },
          parent_tool_use_id: null,
          session_id: SESSION,
        });
        void callBridged(process, 'toolu_A', 'page_open');
      },
      onControl: (process, request) => {
        if (request.subtype === 'interrupt') {
          process.send({
            type: 'user',
            message: { role: 'user', content: [toolResult('toolu_A'), toolResult('toolu_B')] },
            parent_tool_use_id: null,
            session_id: SESSION,
          });
          queueMicrotask(() => process.send(resultMessage(SESSION, 'error_during_execution')));
        }
        return undefined;
      },
    });
    const port = fakeToolsPort([PAGE], () => new Promise(() => undefined));
    const controller = new AbortController();
    const adapter = createClaudeAdapter(cli, {});
    const turn = engineTurn({ tools: port, signal: controller.signal });
    const running = adapter.run(turn);
    await vi.waitFor(() => expect(port.calls).toHaveLength(1));
    controller.abort();
    expect((await running).status).toBe('cancelled');
    await adapter.dispose?.();
    const ends = turn.events.filter((event) => event.kind === 'tool' && event.phase === 'end');
    expect(ends).toEqual([
      { kind: 'tool', phase: 'end', callId: 'toolu_A', status: 'cancelled', output: '' },
      { kind: 'tool', phase: 'end', callId: 'toolu_B', status: 'error', output: synthesized },
    ]);
  });

  /**
   * 一轮里两条调用：程序自带的工具报失败，桥接工具经进程内服务调到端口（端口交回 `answer`），
   * 程序按应答的错误标记报回结果。交回给程序的应答与两行的结束帧。
   */
  async function failedCalls(answer: ProviderToolResult) {
    const replies: unknown[] = [];
    const cli = fakeClaudeCli({
      onUser: (process) => {
        process.send({
          type: 'assistant',
          message: {
            id: 'msg-own',
            role: 'assistant',
            content: [{ type: 'tool_use', id: 'toolu_B', name: 'Bash', input: { command: 'pwd' } }],
          },
          parent_tool_use_id: null,
          session_id: SESSION,
        });
        process.send({
          type: 'user',
          message: {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'toolu_B',
                is_error: true,
                content: 'own-failed',
              },
            ],
          },
          parent_tool_use_id: null,
          session_id: SESSION,
        });
        void callBridged(process, 'toolu_A', 'page_open').then((reply) => replies.push(reply));
      },
    });
    const adapter = createClaudeAdapter(cli, {});
    const turn = engineTurn({ tools: fakeToolsPort([PAGE], () => answer) });
    expect((await adapter.run(turn)).status).toBe('completed');
    await adapter.dispose?.();
    const ends = turn.events.filter((event) => event.kind === 'tool' && event.phase === 'end');
    return { replies, ends };
  }

  it('端口按取消结算的桥接工具：这一行按取消收场；程序收到的应答仍是带正文的错误结果；自带工具的失败照旧', async () => {
    const content = [{ type: 'text' as const, text: 'cancelled-by-user' }];
    const { replies, ends } = await failedCalls({ content, isError: true, cancelled: true });
    expect(replies).toEqual([{ jsonrpc: '2.0', id: 2, result: { content, isError: true } }]);
    expect(ends).toEqual([
      { kind: 'tool', phase: 'end', callId: 'toolu_B', status: 'error', output: 'own-failed' },
      { kind: 'tool', phase: 'end', callId: 'toolu_A', status: 'cancelled', output: '' },
    ]);
  });

  it('端口按失败结算的桥接工具：这一行照旧按失败收场，带结果正文', async () => {
    const content = [{ type: 'text' as const, text: 'tool-failed' }];
    const { ends } = await failedCalls({ content, isError: true });
    expect(ends).toEqual([
      { kind: 'tool', phase: 'end', callId: 'toolu_B', status: 'error', output: 'own-failed' },
      { kind: 'tool', phase: 'end', callId: 'toolu_A', status: 'error', output: 'tool-failed' },
    ]);
  });

  it('挂了桥且经宿主询问的一轮失败：失败详情里没有 SDK 对放行名单打的那条告警', async () => {
    const cli = fakeClaudeCli({
      onUser: (process) => {
        process.send({ type: 'system', subtype: 'init', session_id: SESSION });
        process.send(resultMessage(SESSION, 'error_during_execution'));
      },
    });
    const adapter = createClaudeAdapter(cli, {});
    const turn = engineTurn({ tools: fakeToolsPort([PAGE]), permission: fakePermissionPort() });
    const result = await adapter.run(turn);
    await adapter.dispose?.();
    expect(result.status).toBe('failed');
    expect(flagValue(sessionLaunches(cli)[0]!.args, '--permission-prompts')).toBe('host');
    expect(JSON.stringify([result.error, turn.events])).not.toContain('CAN_USE_TOOL_SHADOWED');
  });
});
