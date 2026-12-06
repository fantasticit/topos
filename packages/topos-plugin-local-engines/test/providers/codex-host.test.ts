/**
 * **P2-6 Codex 常驻宿主：每用户 × 工作区一个 app-server，多 thread。**
 *
 * 假 app-server（`fake-codex-app-server.ts`）按 `research/codex-schema` 的方法与字段应答；断言只看
 * 进程数、请求方法与参数、事件种类与归属、答复形状和次数，不看文案。计时用手动时钟（空闲回收）。
 */
import { describe, expect, it, vi } from 'vitest';

import type { ProviderEvent, ProviderResult, ProviderTurn } from '@/ports.js';
import type { ServerAnswer } from '@/providers/json-rpc.js';
import {
  CODEX_HOST_IDLE_MS,
  CodexHosts,
  type CodexServerRequest,
} from '@/providers/codex-thread.js';
import { createCodexAdapter } from '@/providers/codex.js';
import {
  fakeAppServer,
  turnInputText,
  type FakeAppServer,
  type FakeAppServerScript,
  type FakeCodexProcess,
} from '@test/fixtures/engine/fake-codex-app-server.js';

interface Said {
  readonly events: ProviderEvent[];
  readonly controller: AbortController;
  readonly result: Promise<ProviderResult>;
}

interface Line {
  readonly key: string;
  readonly cwd?: string;
  readonly sessionId?: string;
  readonly access?: ProviderTurn['access'];
  readonly model?: string;
  readonly canRebuildContext?: boolean;
  readonly permission?: ProviderTurn['permission'];
}

function turnOf(text: string, line: Line, events: ProviderEvent[], signal: AbortSignal) {
  return {
    profile: {
      id: 'engine:codex',
      name: 'Codex',
      provider: 'codex' as const,
      command: 'codex',
      enabled: true,
      ...(line.model === undefined ? { effort: 'low' } : { model: line.model }),
    },
    cwd: line.cwd ?? '/ws/a',
    prompt: text,
    sessionKey: line.key,
    access: line.access ?? { level: 'workspace-write' as const },
    signal,
    ...(line.sessionId === undefined ? {} : { sessionId: line.sessionId }),
    ...(line.canRebuildContext ? { canRebuildContext: true } : {}),
    ...(line.permission === undefined ? {} : { permission: line.permission }),
    async emit(event: ProviderEvent) {
      events.push(event);
    },
  } satisfies ProviderTurn;
}

function say(hosts: CodexHosts, text: string, line: Line): Said {
  const events: ProviderEvent[] = [];
  const controller = new AbortController();
  return {
    events,
    controller,
    result: hosts.run(turnOf(text, line, events, controller.signal)),
  };
}

function textOf(events: readonly ProviderEvent[]): string {
  return events.flatMap((event) => (event.kind === 'text' ? [event.text] : [])).join('');
}

function terminals(events: readonly ProviderEvent[]): number {
  return events.filter((event) => event.kind === 'terminal').length;
}

/** 手动时钟：只有空闲回收与中断结算用它。 */
function manualTimers() {
  let now = 0;
  const tasks = new Map<number, { at: number; run: () => void }>();
  let next = 0;
  return {
    setTimeout(run: () => void, delay: number) {
      next += 1;
      tasks.set(next, { at: now + delay, run });
      return next;
    },
    clearTimeout(handle: unknown) {
      tasks.delete(handle as number);
    },
    advance(ms: number) {
      now += ms;
      for (const [handle, task] of [...tasks]) {
        if (task.at <= now) {
          tasks.delete(handle);
          task.run();
        }
      }
    },
  };
}

function rig(script: FakeAppServerScript = {}, extra: Partial<{ requestTimeoutMs: number }> = {}) {
  const server = fakeAppServer(script);
  const timers = manualTimers();
  const handled: CodexServerRequest[] = [];
  let answer: (request: CodexServerRequest) => Promise<ServerAnswer> = async () => ({
    result: { decision: 'decline' },
  });
  const hosts = new CodexHosts({
    supervisor: server,
    env: {},
    timers,
    serverRequests: (request) => {
      handled.push(request);
      return answer(request);
    },
    ...extra,
  });
  return {
    server,
    timers,
    hosts,
    handled,
    answerWith(next: typeof answer) {
      answer = next;
    },
  };
}

async function turnStarted(server: FakeAppServer, count: number): Promise<void> {
  await vi.waitFor(() =>
    expect(server.processes.flatMap((process) => process.turns)).toHaveLength(count),
  );
}

function turnOfThread(process: FakeCodexProcess, index: number) {
  return process.turns[index]!;
}

describe('同一用户：每工作区一个常驻进程，多 thread', () => {
  it('两工作区三会话：两个进程；同工作区两会话共用一个；每个会话只收到自己 thread 的事件', async () => {
    const { server, hosts } = rig({ hold: true });
    const a = say(hosts, '甲', { key: 'a', cwd: '/ws/a' });
    const b = say(hosts, '乙', { key: 'b', cwd: '/ws/a' });
    const c = say(hosts, '丙', { key: 'c', cwd: '/ws/b' });
    await turnStarted(server, 3);
    expect(server.processes.map((process) => process.launch.cwd)).toEqual(['/ws/a', '/ws/b']);
    const [first, second] = server.processes as [FakeCodexProcess, FakeCodexProcess];
    const tA = turnOfThread(first, 0);
    const tB = turnOfThread(first, 1);
    const tC = turnOfThread(second, 0);
    // 交错：先完成乙（带正文），再丙，最后甲。
    first.complete(tB.threadId, tB.turnId, 'completed', 'B-out');
    second.complete(tC.threadId, tC.turnId, 'completed', 'C-out');
    first.complete(tA.threadId, tA.turnId, 'completed', 'A-out');
    const results = await Promise.all([a.result, b.result, c.result]);
    expect(results.map((result) => result.status)).toEqual(['completed', 'completed', 'completed']);
    expect([textOf(a.events), textOf(b.events), textOf(c.events)]).toEqual([
      'A-out',
      'B-out',
      'C-out',
    ]);
    expect(server.requestsOf('initialize')).toHaveLength(2);
    expect(server.processes.map((process) => process.stops)).toEqual([0, 0]);
    await hosts.dispose();
    expect(server.processes.map((process) => process.stops)).toEqual([1, 1]);
  });

  it('停止一个会话只发 turn/interrupt：进程不停，同进程的另一会话照常完成', async () => {
    const { server, hosts } = rig({ hold: true });
    const a = say(hosts, '甲', { key: 'a' });
    const b = say(hosts, '乙', { key: 'b' });
    await turnStarted(server, 2);
    const process = server.processes[0]!;
    const tA = turnOfThread(process, 0);
    a.controller.abort();
    expect((await a.result).status).toBe('cancelled');
    expect(server.requestsOf('turn/interrupt').map((one) => one.params)).toEqual([
      { threadId: tA.threadId, turnId: tA.turnId },
    ]);
    expect(process.stops).toBe(0);
    const tB = turnOfThread(process, 1);
    process.complete(tB.threadId, tB.turnId, 'completed', 'B-out');
    expect(await b.result).toMatchObject({ status: 'completed' });
    expect(textOf(b.events)).toBe('B-out');
    expect(process.stops).toBe(0);
    await hosts.dispose();
  });
});

describe('出错退役与续接：不重放结果未知的输入', () => {
  it('进程退出：在跑轮次失败；下一句新进程 thread/resume，turn/start 只含这一句', async () => {
    const { server, hosts } = rig({ hold: true });
    const first = say(hosts, '第一句', { key: 'a' });
    await turnStarted(server, 1);
    server.processes[0]!.exit(1);
    const failed = await first.result;
    expect(failed.status).toBe('failed');
    expect(failed.sessionId).toBeDefined();
    const second = say(hosts, '第二句', { key: 'a', sessionId: failed.sessionId! });
    await turnStarted(server, 2);
    const next = server.processes[1]!;
    expect(next.requests.map((one) => one.method)).toEqual([
      'initialize',
      'initialized',
      'thread/resume',
      'turn/start',
    ]);
    expect(next.requests[2]!.params).toMatchObject({ threadId: failed.sessionId });
    expect(server.requestsOf('turn/start').map((one) => turnInputText(one.params))).toEqual([
      '第一句',
      '第二句',
    ]);
    const turn = turnOfThread(next, 0);
    next.complete(turn.threadId, turn.turnId, 'completed', 'ok');
    expect((await second.result).status).toBe('completed');
    await hosts.dispose();
  });

  it('退出与解析失败同时到达：只退役一次，进程只停一次，每个在跑轮次只结算一次', async () => {
    const { server, hosts } = rig({ hold: true });
    const a = say(hosts, '甲', { key: 'a' });
    const b = say(hosts, '乙', { key: 'b' });
    await turnStarted(server, 2);
    const process = server.processes[0]!;
    process.raw('{not json');
    process.exit(1);
    const results = await Promise.all([a.result, b.result]);
    expect(results.map((result) => result.status)).toEqual(['failed', 'failed']);
    expect([terminals(a.events), terminals(b.events)]).toEqual([1, 1]);
    expect(process.stops).toBe(1);
    await hosts.dispose();
    expect(process.stops).toBe(1);
  });

  it('旧进程迟到的通知与审批请求不进新代：同一 thread 续接后照样隔离', async () => {
    const { server, hosts, handled } = rig({ hold: true });
    const first = say(hosts, '第一句', { key: 'a' });
    await turnStarted(server, 1);
    const old = server.processes[0]!;
    old.exit(1);
    const failed = await first.result;
    const second = say(hosts, '第二句', { key: 'a', sessionId: failed.sessionId! });
    await turnStarted(server, 2);
    const next = server.processes[1]!;
    const turn = turnOfThread(next, 0);
    // 旧进程的输出管道迟到的两行：同一 thread、新轮次的标识。
    old.raw(
      JSON.stringify({
        method: 'item/agentMessage/delta',
        params: { threadId: turn.threadId, turnId: turn.turnId, itemId: 'late', delta: 'stale' },
      }),
    );
    old.raw(
      JSON.stringify({
        id: 99,
        method: 'item/commandExecution/requestApproval',
        params: { threadId: turn.threadId, turnId: turn.turnId, itemId: 'i', startedAtMs: 1 },
      }),
    );
    next.complete(turn.threadId, turn.turnId, 'completed', 'fresh');
    expect((await second.result).status).toBe('completed');
    expect(textOf(second.events)).toBe('fresh');
    expect(handled).toEqual([]);
    await hosts.dispose();
  });

  it('原生会话无法续接且能重建上下文：新建 thread，这一句只送一次', async () => {
    const { server, hosts } = rig({ resumeFails: true });
    const done = await say(hosts, '一句', {
      key: 'a',
      sessionId: 'gone',
      canRebuildContext: true,
    }).result;
    expect(done.status).toBe('completed');
    expect(server.requestsOf('thread/resume')).toHaveLength(1);
    expect(server.requestsOf('thread/start')).toHaveLength(1);
    expect(server.requestsOf('turn/start')).toHaveLength(1);
    await hosts.dispose();
  });

  it('连续两个请求超时：宿主按无响应退役；只超时一次不退役', async () => {
    const { server, hosts } = rig({ silent: ['turn/start'] }, { requestTimeoutMs: 20 });
    const first = await say(hosts, '甲', { key: 'a' }).result;
    expect(first.status).toBe('failed');
    expect(server.processes[0]!.stops).toBe(0);
    // 同一 thread 已加载：第二句直接 `turn/start`，中间没有成功应答，构成连续两次超时。
    const second = await say(hosts, '乙', { key: 'a', sessionId: first.sessionId! }).result;
    expect(second.status).toBe('failed');
    expect(server.requestsOf('thread/start')).toHaveLength(1);
    expect(server.processes[0]!.stops).toBe(1);
    await hosts.dispose();
  });

  it('平台拒绝启动：原样抛出带拒绝码的错误', async () => {
    const denied = Object.assign(new Error('denied'), { code: 'grant-missing' });
    const { hosts } = rig({ launchError: denied });
    await expect(say(hosts, '甲', { key: 'a' }).result).rejects.toBe(denied);
  });
});

describe('原生请求按 thread 路由（P3-C 的接口），P3 前按协议拒绝', () => {
  const port: NonNullable<ProviderTurn['permission']> = {
    owned: () => true,
    ask: async () => ({ outcome: 'rejected' }) as never,
    question: async () => ({ outcome: 'unavailable' }),
  };

  async function active() {
    const setup = rig({ hold: true });
    const said = say(setup.hosts, '甲', { key: 'a', permission: port });
    await turnStarted(setup.server, 1);
    const process = setup.server.processes[0]!;
    return { ...setup, said, process, turn: turnOfThread(process, 0) };
  }

  it('当前轮次的审批请求交给处理器，带进程代号、thread/turn 与该轮的申请端口；答复回给原 id', async () => {
    const { process, turn, handled, hosts } = await active();
    process.request('req-1', 'item/commandExecution/requestApproval', {
      threadId: turn.threadId,
      turnId: turn.turnId,
      itemId: 'i',
      startedAtMs: 1,
    });
    await vi.waitFor(() => expect(process.replies).toHaveLength(1));
    expect(handled).toHaveLength(1);
    expect(handled[0]).toMatchObject({
      generation: 1,
      id: 'req-1',
      threadId: turn.threadId,
      turnId: turn.turnId,
      method: 'item/commandExecution/requestApproval',
    });
    expect(handled[0]!.permission).toBe(port);
    expect(process.replies[0]).toEqual({ id: 'req-1', result: { decision: 'decline' } });
    await hosts.dispose();
  });

  it('未知 thread、非当前轮次：不进处理器，按协议拒绝', async () => {
    const { process, turn, handled, hosts } = await active();
    process.request(1, 'item/fileChange/requestApproval', {
      threadId: 'unknown',
      turnId: turn.turnId,
      itemId: 'i',
    });
    process.request(2, 'item/commandExecution/requestApproval', {
      threadId: turn.threadId,
      turnId: 'old-turn',
      itemId: 'i',
      startedAtMs: 1,
    });
    await vi.waitFor(() => expect(process.replies).toHaveLength(2));
    expect(handled).toEqual([]);
    expect(process.replies).toEqual([
      { id: 1, result: { decision: 'decline' } },
      { id: 2, result: { decision: 'decline' } },
    ]);
    await hosts.dispose();
  });

  it('缺省处理器：审批按协议拒绝，非审批请求回不支持的方法', async () => {
    const server = fakeAppServer({ hold: true });
    const hosts = new CodexHosts({ supervisor: server, env: {} });
    const said = say(hosts, '甲', { key: 'a' });
    await turnStarted(server, 1);
    const process = server.processes[0]!;
    const turn = turnOfThread(process, 0);
    const scope = { threadId: turn.threadId, turnId: turn.turnId, itemId: 'i' };
    process.request(1, 'item/permissions/requestApproval', { ...scope, cwd: '/', permissions: {} });
    process.request(2, 'item/tool/requestUserInput', { ...scope, isBlocking: true, questions: [] });
    await vi.waitFor(() => expect(process.replies).toHaveLength(2));
    expect(process.replies[0]).toEqual({ id: 1, result: { permissions: {}, scope: 'turn' } });
    expect(process.replies[1]).toMatchObject({ id: 2, error: { code: -32601 } });
    said.controller.abort();
    await said.result;
    await hosts.dispose();
  });

  it('原生先结算（serverRequest/resolved）或进程退役：中止处理器的 signal，不回复', async () => {
    const { process, turn, handled, hosts, answerWith, said } = await active();
    answerWith(
      (request) =>
        new Promise((resolve) =>
          request.signal.addEventListener('abort', () =>
            resolve({ result: { decision: 'accept' } }),
          ),
        ),
    );
    const params = { threadId: turn.threadId, turnId: turn.turnId, itemId: 'i', startedAtMs: 1 };
    process.request(7, 'item/commandExecution/requestApproval', params);
    await vi.waitFor(() => expect(handled).toHaveLength(1));
    process.notify('serverRequest/resolved', { requestId: 7, threadId: turn.threadId });
    await vi.waitFor(() => expect(handled[0]!.signal.aborted).toBe(true));
    process.request(8, 'item/commandExecution/requestApproval', params);
    await vi.waitFor(() => expect(handled).toHaveLength(2));
    process.exit(1);
    await said.result;
    expect(handled[1]!.signal.aborted).toBe(true);
    expect(process.replies).toEqual([]);
    await hosts.dispose();
  });

  it('同一请求标识重复到达：只交给处理器一次，只回复一次', async () => {
    const { process, turn, handled, hosts } = await active();
    const params = { threadId: turn.threadId, turnId: turn.turnId, itemId: 'i', startedAtMs: 1 };
    process.request(5, 'item/commandExecution/requestApproval', params);
    process.request(5, 'item/commandExecution/requestApproval', params);
    await vi.waitFor(() => expect(process.replies).toHaveLength(1));
    expect(handled).toHaveLength(1);
    await hosts.dispose();
  });
});

describe('空闲回收、档位变化与模型目录', () => {
  it('空闲 10 分钟关闭进程；轮次进行中不回收；下一句新进程续接原 thread', async () => {
    const { server, hosts, timers } = rig({ hold: true });
    const first = say(hosts, '甲', { key: 'a' });
    await turnStarted(server, 1);
    const process = server.processes[0]!;
    timers.advance(CODEX_HOST_IDLE_MS);
    expect(process.stops).toBe(0);
    const turn = turnOfThread(process, 0);
    process.complete(turn.threadId, turn.turnId, 'completed', 'ok');
    const done = await first.result;
    timers.advance(CODEX_HOST_IDLE_MS - 1);
    expect(process.stops).toBe(0);
    timers.advance(1);
    expect(process.stops).toBe(1);
    const second = say(hosts, '乙', { key: 'a', sessionId: done.sessionId! });
    await turnStarted(server, 2);
    expect(server.processes).toHaveLength(2);
    expect(server.processes[1]!.requests[2]).toMatchObject({
      method: 'thread/resume',
      params: { threadId: done.sessionId },
    });
    second.controller.abort();
    await second.result;
    await hosts.dispose();
  });

  it('同一配置的下一句直接 turn/start；档位变了在同一进程退订后带新档位续接', async () => {
    const { server, hosts } = rig();
    const first = await say(hosts, '甲', { key: 'a' }).result;
    await say(hosts, '乙', { key: 'a', sessionId: first.sessionId! }).result;
    expect(server.requestsOf('thread/resume')).toHaveLength(0);
    await say(hosts, '丙', {
      key: 'a',
      sessionId: first.sessionId!,
      access: { level: 'read-only' },
    }).result;
    expect(server.processes).toHaveLength(1);
    expect(server.requestsOf('thread/unsubscribe').map((one) => one.params)).toEqual([
      { threadId: first.sessionId },
    ]);
    expect(server.requestsOf('thread/resume')[0]!.params).toMatchObject({
      threadId: first.sessionId,
      sandbox: 'read-only',
    });
    expect(server.requestsOf('turn/start')).toHaveLength(3);
    await hosts.dispose();
  });

  it('模型目录与默认推理档复用同一进程，每代只读一次；没有进程时不为它起进程', async () => {
    const { server, hosts } = rig();
    expect(await hosts.models()).toBeUndefined();
    expect(server.processes).toHaveLength(0);
    const first = await say(hosts, '甲', { key: 'a', model: 'gpt-a' }).result;
    await say(hosts, '乙', { key: 'a', model: 'gpt-a', sessionId: first.sessionId! }).result;
    expect(server.requestsOf('turn/start').map((one) => one.params?.effort)).toEqual([
      'high',
      'high',
    ]);
    const models = await hosts.models();
    expect(models?.map((item) => item.model)).toEqual(['gpt-a']);
    expect(server.processes).toHaveLength(1);
    expect(server.requestsOf('model/list')).toHaveLength(1);
    await hosts.dispose();
  });
});

describe('适配器分流', () => {
  it('带会话键的引擎轮次进常驻宿主、不带会话键的轮次仍每轮一个进程且结束即停', async () => {
    const server = fakeAppServer();
    const adapter = createCodexAdapter(server, {});
    const engine = turnOf('', { key: 'a' }, [], new AbortController().signal).profile;
    expect(adapter.persistentSession?.(engine)).toBe(true);
    expect(
      adapter.persistentSession?.({
        id: 'member',
        name: 'M',
        provider: 'codex',
        command: 'codex',
        enabled: true,
      }),
    ).toBe(false);
    const signal = new AbortController().signal;
    await adapter.run(turnOf('甲', { key: 'a' }, [], signal));
    await adapter.run(turnOf('乙', { key: 'a' }, [], signal));
    expect(server.processes).toHaveLength(1);
    const keyed: { -readonly [K in keyof ProviderTurn]?: ProviderTurn[K] } = turnOf(
      '丙',
      { key: 'a' },
      [],
      signal,
    );
    delete keyed.sessionKey;
    await adapter.run(keyed as ProviderTurn);
    expect(server.processes).toHaveLength(2);
    expect(server.processes.map((process) => process.stops)).toEqual([0, 1]);
    await adapter.dispose?.();
    expect(server.processes[0]!.stops).toBe(1);
  });
});
