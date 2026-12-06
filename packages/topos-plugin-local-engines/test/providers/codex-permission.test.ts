/**
 * P3-C：Codex app-server 的原生审批请求归一成中性权限申请，答复只回单次范围。
 *
 * 字段与决定值出自 `research/codex-schema`（codex-cli 0.171.0）：命令审批参数
 * `CommandExecutionRequestApprovalParams.json`（`approvalId`:418、`command`:422、`cwd`:433、`itemId`:449、
 * `kind`:452 / 枚举 :214、:219、`networkApprovalContext`:461）；文件变更参数
 * `FileChangeRequestApprovalParams.json`（`grantRoot`:4）；答复 `CommandExecutionRequestApprovalResponse.json`
 * 与 `FileChangeRequestApprovalResponse.json`（`accept` / `decline`）。这里核对归一、答复与执行记录三张表，
 * 并经假 app-server 走一遍常驻宿主；按录制回放的契约在 `codex-permission-replay.test.ts`。
 */
import { describe, expect, it, vi } from 'vitest';

import type { ProviderEvent, ProviderTurn } from '@/ports.js';
import { CodexHosts, type CodexServerRequest } from '@/providers/codex-thread.js';
import {
  CodexExecutions,
  codexPermissionRequest,
  codexServerRequests,
} from '@/providers/codex-permission.js';
import { APPROVED_PERMISSION_TITLES } from '@/providers/permission-titles.js';
import { TOOL_BRIDGE_SERVER } from '@/providers/tool-bridge.js';
import { fakeAppServer, type FakeAppServer } from '@test/fixtures/engine/fake-codex-app-server.js';
import {
  fakePermissionPort,
  type FakePermissionPort,
} from '@test/fixtures/engine/fake-permission-port.js';

const COMMAND = 'item/commandExecution/requestApproval';
const FILE_CHANGE = 'item/fileChange/requestApproval';
const WORKSPACE = '/ws/a';

function request(
  method: string,
  params: Record<string, unknown>,
  extra: Partial<CodexServerRequest> = {},
): CodexServerRequest {
  return {
    generation: 2,
    id: 9,
    method,
    params: { threadId: 't', turnId: 'u', itemId: 'item-1', startedAtMs: 1, ...params },
    threadId: 't',
    turnId: 'u',
    cwd: WORKSPACE,
    signal: new AbortController().signal,
    ...extra,
  };
}

describe('归一：三类原生请求 → 中性申请', () => {
  it('命令：带命令原文时是精确命令越界，运行目录取原生给的；关联键带进程代、thread、item 与回调标识', () => {
    const asked = codexPermissionRequest(
      request(COMMAND, { command: 'touch ../x', cwd: '/ws/a/sub', approvalId: 'cb-1' }),
    );
    expect(asked).toMatchObject({
      callId: '2:t:item-1:cb-1',
      category: 'command',
      violation: { kind: 'command.exact', command: 'touch ../x', cwd: '/ws/a/sub' },
    });
    expect(asked?.toolName).toBe(APPROVED_PERMISSION_TITLES.command);
    expect(asked?.input).toMatchObject({ command: 'touch ../x' });
  });

  it('命令：原生不给运行目录时取宿主启动目录；`approvalId` 为空时关联键不带它', () => {
    const asked = codexPermissionRequest(request(COMMAND, { command: 'ls', approvalId: null }));
    expect(asked?.callId).toBe('2:t:item-1');
    expect(asked?.violation).toMatchObject({ kind: 'command.exact', cwd: WORKSPACE });
  });

  it('带网络上下文：访问网络，出网目标取原生的主机与协议', () => {
    const asked = codexPermissionRequest(
      request(COMMAND, {
        command: 'curl https://127.0.0.1:8443',
        networkApprovalContext: { host: '127.0.0.1', protocol: 'https' },
      }),
    );
    expect(asked?.category).toBe('network');
    expect(asked?.violation).toEqual({
      kind: 'network.egress',
      host: '127.0.0.1',
      protocol: 'https',
    });
    expect(asked?.toolName).toBe(APPROVED_PERMISSION_TITLES.network);
  });

  it('向运行中的命令写入（`kind: writeStdin`）：单列一类，不冒充执行命令', () => {
    const asked = codexPermissionRequest(request(COMMAND, { kind: 'writeStdin', command: 'y' }));
    expect(asked?.category).toBe('command-input');
    expect(asked?.violation).toMatchObject({ kind: 'tool.side-effect', effect: 'process' });
    expect(asked?.toolName).toBe(APPROVED_PERMISSION_TITLES['command-input']);
  });

  it('命令原文为空：仍是执行命令，越界按进程副作用', () => {
    const asked = codexPermissionRequest(request(COMMAND, { command: null }));
    expect(asked?.category).toBe('command');
    expect(asked?.violation).toMatchObject({ kind: 'tool.side-effect', effect: 'process' });
  });

  it('文件变更：只有 `grantRoot` 为空时归一为写入文件', () => {
    const asked = codexPermissionRequest(request(FILE_CHANGE, { grantRoot: null }));
    expect(asked?.category).toBe('file-write');
    expect(asked?.violation).toMatchObject({ kind: 'tool.side-effect', effect: 'write' });
    expect(codexPermissionRequest(request(FILE_CHANGE, {}))?.category).toBe('file-write');
  });

  it.each([
    [
      '人工检查点（`humanCommand`，未声明 `requiredHumanApproval`）',
      COMMAND,
      { kind: 'humanCommand' },
    ],
    ['认不出的 kind', COMMAND, { kind: 'somethingNew', command: 'ls' }],
    ['带 `grantRoot` 的文件变更（会话级写根）', FILE_CHANGE, { grantRoot: '/ws' }],
    ['扩权', 'item/permissions/requestApproval', { cwd: '/', permissions: {} }],
    ['扩展服务征询', 'mcpServer/elicitation/request', { serverName: 's' }],
    ['向用户提问', 'item/tool/requestUserInput', { isBlocking: true, questions: [] }],
  ])('%s：不归一（直接拒绝、不出卡）', (_name, method, params) => {
    expect(codexPermissionRequest(request(method, params))).toBeUndefined();
  });
});

describe('答复：按平台给的范围回单次或本会话', () => {
  const handler = codexServerRequests();

  it('宿主放行且范围为本会话（用户选了本次任务期间）→ acceptForSession', async () => {
    const port = fakePermissionPort();
    const answer = handler(request(COMMAND, { command: 'ls' }, { permission: port }));
    await vi.waitFor(() => expect(port.asks).toHaveLength(1));
    port.asks[0]!.settle('allowed-once', 'session');
    expect(await answer).toEqual({ result: { decision: 'acceptForSession' } });
  });

  it.each([
    ['allowed-once', 'accept'],
    ['rejected', 'decline'],
    ['cancelled', 'decline'],
    ['unavailable', 'decline'],
  ] as const)('宿主 %s → %s', async (decision, native) => {
    const port = fakePermissionPort();
    for (const method of [COMMAND, FILE_CHANGE]) {
      const answer = handler(request(method, { command: 'ls' }, { permission: port }));
      await vi.waitFor(() => expect(port.asks.length).toBeGreaterThan(0));
      port.asks.at(-1)!.settle(decision);
      // 逐字节：只有 `decision` 一个键；范围不是本会话时不出现 `acceptForSession`。
      expect(JSON.stringify(await answer)).toBe(JSON.stringify({ result: { decision: native } }));
    }
  });

  it.each([
    ['humanCommand', COMMAND, { kind: 'humanCommand' }, { result: { decision: 'decline' } }],
    ['grantRoot', FILE_CHANGE, { grantRoot: '/ws' }, { result: { decision: 'decline' } }],
    [
      '扩权',
      'item/permissions/requestApproval',
      { cwd: '/', permissions: {} },
      { result: { permissions: {}, scope: 'turn' } },
    ],
    [
      '扩展服务征询',
      'mcpServer/elicitation/request',
      { serverName: 's' },
      { result: { action: 'decline' } },
    ],
  ])('%s：直接按协议拒绝，不调用申请端口', async (_name, method, params, expected) => {
    const port = fakePermissionPort();
    expect(await handler(request(method, params, { permission: port }))).toEqual(expected);
    expect(port.asks).toEqual([]);
  });

  it('本插件自己的工具服务来的征询也回拒绝：免征询配置没生效时，工具不会绕过平台闸门执行', async () => {
    const port = fakePermissionPort();
    const answer = await handler(
      request(
        'mcpServer/elicitation/request',
        { serverName: TOOL_BRIDGE_SERVER, _meta: { codex_approval_kind: 'mcp_tool_call' } },
        { permission: port },
      ),
    );
    expect(answer).toEqual({ result: { action: 'decline' } });
    expect(port.asks).toEqual([]);
  });

  it('向用户提问不是审批：不调用申请端口；没有题时回空答复、不出卡', async () => {
    const port = fakePermissionPort();
    const answer = await handler(
      request('item/tool/requestUserInput', { isBlocking: true }, { permission: port }),
    );
    expect(answer).toEqual({ result: { answers: {} } });
    expect(port.asks).toEqual([]);
    expect(port.questions).toEqual([]);
  });

  it('带审批类别的表单征询（工具调用审批换壳）：decline，不出提问卡', async () => {
    const port = fakePermissionPort();
    const answer = await handler(
      request(
        'mcpServer/elicitation/request',
        {
          serverName: 's',
          mode: 'form',
          message: '允许吗',
          requestedSchema: { type: 'object', properties: { note: { type: 'string' } } },
          _meta: { codex_approval_kind: 'mcp_tool_call' },
        },
        { permission: port },
      ),
    );
    expect(answer).toEqual({ result: { action: 'decline' } });
    expect(port.questions).toEqual([]);
  });

  it('没有申请端口、会话已不归本插件、端口抛错：一律 decline，不出卡', async () => {
    expect(await handler(request(COMMAND, { command: 'ls' }))).toEqual({
      result: { decision: 'decline' },
    });
    const unowned = fakePermissionPort();
    unowned.owner = false;
    expect(await handler(request(COMMAND, { command: 'ls' }, { permission: unowned }))).toEqual({
      result: { decision: 'decline' },
    });
    expect(unowned.asks).toEqual([]);
    const broken = fakePermissionPort();
    broken.failure = new Error('端口失效');
    expect(await handler(request(COMMAND, { command: 'ls' }, { permission: broken }))).toEqual({
      result: { decision: 'decline' },
    });
  });

  it('撤回（原生先结算或进程退役）：申请随之撤回，答复交回 undefined（不回复）', async () => {
    const port = fakePermissionPort();
    const controller = new AbortController();
    const answer = handler(
      request(COMMAND, { command: 'ls' }, { permission: port, signal: controller.signal }),
    );
    await vi.waitFor(() => expect(port.asks).toHaveLength(1));
    controller.abort();
    expect(await answer).toBeUndefined();
    expect(port.asks[0]!.signal.aborted).toBe(true);
  });
});

describe('执行记录：放行后按 item 终态回报一次', () => {
  async function allowed(executions: CodexExecutions, port: FakePermissionPort, itemId: string) {
    const handler = codexServerRequests(executions);
    const answer = handler(request(COMMAND, { command: 'ls', itemId }, { permission: port }));
    await vi.waitFor(() => expect(port.asks.length).toBeGreaterThan(0));
    port.asks.at(-1)!.settle('allowed-once');
    await answer;
  }

  it('命令完成回报成功与退出码；非零退出回报失败；同一 item 第二次终态不再回报', async () => {
    const port = fakePermissionPort();
    const executions = new CodexExecutions();
    await allowed(executions, port, 'ok-item');
    await allowed(executions, port, 'bad-item');
    const done = (id: string, status: string, exitCode: number | null) => ({
      threadId: 't',
      turnId: 'u',
      item: { type: 'commandExecution', id, status, exitCode },
    });
    executions.observe(2, 't', 'item/completed', done('ok-item', 'completed', 0));
    executions.observe(2, 't', 'item/completed', done('bad-item', 'failed', 3));
    executions.observe(2, 't', 'item/completed', done('ok-item', 'completed', 0));
    await vi.waitFor(() => expect(port.executions).toHaveLength(2));
    expect(port.executions).toEqual([
      { ok: true, exitCode: 0 },
      { ok: false, exitCode: 3 },
    ]);
  });

  it('别的进程代、别的 thread 的同名 item 不算；未放行的不记', async () => {
    const port = fakePermissionPort();
    const executions = new CodexExecutions();
    await allowed(executions, port, 'x');
    const item = { item: { type: 'commandExecution', id: 'x', status: 'completed', exitCode: 0 } };
    executions.observe(3, 't', 'item/completed', item);
    executions.observe(2, 'other', 'item/completed', item);
    const handler = codexServerRequests(executions);
    const rejected = handler(
      request(COMMAND, { command: 'ls', itemId: 'y' }, { permission: port }),
    );
    await vi.waitFor(() => expect(port.asks).toHaveLength(2));
    port.asks[1]!.settle('rejected');
    await rejected;
    executions.observe(2, 't', 'item/completed', {
      item: { type: 'commandExecution', id: 'y', status: 'declined', exitCode: null },
    });
    expect(port.executions).toEqual([]);
  });
});

interface Said {
  readonly events: ProviderEvent[];
  readonly controller: AbortController;
  readonly result: Promise<unknown>;
}

function say(
  hosts: CodexHosts,
  permission: ProviderTurn['permission'],
  access: ProviderTurn['access'] = { level: 'workspace-write' },
): Said {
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
    cwd: WORKSPACE,
    prompt: '甲',
    sessionKey: 'a',
    signal: controller.signal,
    ...(access === undefined ? {} : { access }),
    ...(permission === undefined ? {} : { permission }),
    async emit(event) {
      events.push(event);
    },
  };
  return { events, controller, result: hosts.run(turn) };
}

async function activeTurn(server: FakeAppServer) {
  await vi.waitFor(() => expect(server.processes[0]?.turns).toHaveLength(1));
  const process = server.processes[0]!;
  return { process, ...process.turns[0]! };
}

describe('常驻宿主上的缺省处理器（越界询问档）', () => {
  it('越界询问档且有端口：thread 配 on-request + user；审批经端口出卡，允许回原 id 的 accept', async () => {
    const server = fakeAppServer({ hold: true });
    const hosts = new CodexHosts({ supervisor: server, env: {} });
    const port = fakePermissionPort();
    const said = say(hosts, port);
    const { process, threadId, turnId } = await activeTurn(server);
    expect(server.requestsOf('thread/start')[0]!.params).toMatchObject({
      sandbox: 'workspace-write',
      approvalPolicy: 'on-request',
      approvalsReviewer: 'user',
    });
    process.request('r-1', COMMAND, {
      threadId,
      turnId,
      itemId: 'i',
      startedAtMs: 1,
      command: 'x',
    });
    await vi.waitFor(() => expect(port.asks).toHaveLength(1));
    expect(port.asks[0]!.request.callId).toBe(`1:${threadId}:i`);
    port.asks[0]!.settle('allowed-once');
    await vi.waitFor(() => expect(process.replies).toHaveLength(1));
    expect(JSON.stringify(process.replies[0])).toBe('{"id":"r-1","result":{"decision":"accept"}}');
    process.notify('item/completed', {
      threadId,
      turnId,
      item: { type: 'commandExecution', id: 'i', status: 'completed', exitCode: 0 },
    });
    await vi.waitFor(() => expect(port.executions).toEqual([{ ok: true, exitCode: 0 }]));
    process.complete(threadId, turnId);
    await said.result;
    await hosts.dispose();
  });

  it.each([
    ['没有端口（召唤、成员、命令行）', undefined, { level: 'workspace-write' }, 'never', undefined],
    [
      '自动档',
      'port',
      { level: 'workspace-write', nativeReview: true },
      'on-request',
      'auto_review',
    ],
    ['完全放行', 'port', { level: 'full' }, 'never', undefined],
  ] as const)(
    '%s：不经宿主出卡，审批请求一律 decline',
    async (_name, withPort, access, policy, reviewer) => {
      const server = fakeAppServer({ hold: true });
      const hosts = new CodexHosts({ supervisor: server, env: {} });
      const port = fakePermissionPort();
      const said = say(hosts, withPort === 'port' ? port : undefined, access);
      const { process, threadId, turnId } = await activeTurn(server);
      const params = server.requestsOf('thread/start')[0]!.params!;
      expect(params.approvalPolicy).toBe(policy);
      expect(params.approvalsReviewer).toBe(reviewer);
      process.request(1, COMMAND, { threadId, turnId, itemId: 'i', startedAtMs: 1, command: 'x' });
      await vi.waitFor(() => expect(process.replies).toHaveLength(1));
      expect(process.replies[0]).toEqual({ id: 1, result: { decision: 'decline' } });
      expect(port.asks).toEqual([]);
      process.complete(threadId, turnId);
      await said.result;
      await hosts.dispose();
    },
  );

  it('同一请求标识重复到达：只申请一次、只回复一次', async () => {
    const server = fakeAppServer({ hold: true });
    const hosts = new CodexHosts({ supervisor: server, env: {} });
    const port = fakePermissionPort();
    const said = say(hosts, port);
    const { process, threadId, turnId } = await activeTurn(server);
    const params = { threadId, turnId, itemId: 'i', startedAtMs: 1, command: 'x' };
    process.request(5, FILE_CHANGE, params);
    process.request(5, FILE_CHANGE, params);
    await vi.waitFor(() => expect(port.asks).toHaveLength(1));
    port.asks[0]!.settle('rejected');
    await vi.waitFor(() => expect(process.replies).toHaveLength(1));
    process.complete(threadId, turnId);
    await said.result;
    expect(port.asks).toHaveLength(1);
    expect(process.replies).toEqual([{ id: 5, result: { decision: 'decline' } }]);
    await hosts.dispose();
  });

  it('原生先结算（serverRequest/resolved）：撤回申请，不回复；未知 thread 不出卡', async () => {
    const server = fakeAppServer({ hold: true });
    const hosts = new CodexHosts({ supervisor: server, env: {} });
    const port = fakePermissionPort();
    const said = say(hosts, port);
    const { process, threadId, turnId } = await activeTurn(server);
    process.request(7, COMMAND, { threadId, turnId, itemId: 'i', startedAtMs: 1, command: 'x' });
    await vi.waitFor(() => expect(port.asks).toHaveLength(1));
    process.notify('serverRequest/resolved', { requestId: 7, threadId });
    await vi.waitFor(() => expect(port.asks[0]!.signal.aborted).toBe(true));
    process.request(8, COMMAND, { threadId: 'ghost', turnId, itemId: 'j', startedAtMs: 1 });
    await vi.waitFor(() => expect(process.replies).toHaveLength(1));
    expect(process.replies).toEqual([{ id: 8, result: { decision: 'decline' } }]);
    expect(port.asks).toHaveLength(1);
    process.complete(threadId, turnId);
    await said.result;
    await hosts.dispose();
  });
});
