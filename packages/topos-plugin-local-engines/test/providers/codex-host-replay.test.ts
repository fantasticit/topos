/**
 * **P2-6 录制回放契约：常驻宿主跑在真实 Codex 0.171.0 录制的线协议上。**
 *
 *  - `codex-multi-1796132811214.jsonl`（V02）：一个进程三 thread 交错推送；首会话在活跃轮次中被中断
 *    （录制 121–122、128 行），另两会话正常完成（96、101 行）。
 *  - `codex-recovery-1796131667437.jsonl`（V02）：首进程在轮次中退出（51 行）；第二进程 `thread/resume`
 *    同一 thread（56/68 行）后只发新输入（70 行）。
 *
 * 回放服务器（`replayAppServer`）只在客户端发出同方法、同序号的请求后才交出录制的应答，所以这里证明的
 * 是「宿主的请求序列与录制兼容、事件按 thread 归属」，不是逐字节复刻。
 */
import { describe, expect, it, vi } from 'vitest';

import type { ProviderEvent, ProviderResult, ProviderTurn } from '@/ports.js';
import { CodexHosts } from '@/providers/codex-thread.js';
import { record } from '@/providers/shared.js';
import { replayAppServer, turnInputText } from '@test/fixtures/engine/fake-codex-app-server.js';
import { loadRecording, type RecordedLine } from '@test/fixtures/engine/recording.js';

const MULTI = 'd3f40a4823d3fcb185e5db3b7c05d7795bced213aa78878e09bb0e3e94c74d18';
const RECOVERY = '88004e71a032726dd9cfcfb084a650ff6f6e40d67855e33ff26e558c245ff2fd';

function turnOf(
  text: string,
  key: string,
  events: ProviderEvent[],
  signal: AbortSignal,
  sessionId?: string,
): ProviderTurn {
  return {
    // 档案写了思考档位：不读模型目录（录制里没有 `model/list`）。
    profile: {
      id: 'engine:codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      enabled: true,
      effort: 'low',
    },
    cwd: `/ws/${key}`,
    prompt: text,
    sessionKey: key,
    access: { level: 'workspace-write' },
    signal,
    ...(sessionId === undefined ? {} : { sessionId }),
    async emit(event) {
      events.push(event);
    },
  };
}

/** 录制里各 thread 的正文增量所属条目（`item/agentMessage/delta` 的 `itemId`）。 */
function deltaItems(lines: readonly RecordedLine[]): Map<string, Set<string>> {
  const items = new Map<string, Set<string>>();
  for (const line of lines) {
    const data = record(line.data);
    if (line.event === 'receive' && data.method === 'item/agentMessage/delta') {
      const params = record(data.params);
      const set = items.get(String(params.threadId)) ?? new Set<string>();
      set.add(String(params.itemId));
      items.set(String(params.threadId), set);
    }
  }
  return items;
}

function sessionOf(events: readonly ProviderEvent[]): string | undefined {
  return events.flatMap((event) => (event.kind === 'session' ? [event.sessionId] : []))[0];
}

function textItems(events: readonly ProviderEvent[]): Set<string> {
  return new Set(
    events.flatMap((event) =>
      event.kind === 'text' && event.messageId !== undefined ? [event.messageId] : [],
    ),
  );
}

describe('录制回放：一个进程三 thread', () => {
  it('交错通知按 thread 归属；中断首会话只发 turn/interrupt，另两会话完成，始终一个进程', async () => {
    const lines = loadRecording('codex-multi-1796132811214.jsonl', MULTI);
    const server = replayAppServer(lines);
    // 同一工作区才共用一个进程：三会话给同一执行目录。
    const hosts = new CodexHosts({ supervisor: server, env: {} });
    const sessions = ['a', 'b', 'c'].map(() => ({
      events: [] as ProviderEvent[],
      controller: new AbortController(),
    }));
    const results: Promise<ProviderResult>[] = sessions.map((session, index) =>
      hosts.run({
        ...turnOf(`句${index}`, `k${index}`, session.events, session.controller.signal),
        cwd: '/ws/shared',
      }),
    );
    const [first, second, third] = results as [
      Promise<ProviderResult>,
      Promise<ProviderResult>,
      Promise<ProviderResult>,
    ];
    const settled = await Promise.all([second, third]);
    expect(settled.map((result) => result.status)).toEqual(['completed', 'completed']);
    sessions[0]!.controller.abort();
    expect((await first).status).toBe('cancelled');

    expect(server.processes).toHaveLength(1);
    expect(server.processes[0]!.stops).toBe(0);
    const interrupts = server.requestsOf('turn/interrupt');
    expect(interrupts).toHaveLength(1);
    expect(interrupts[0]!.params).toMatchObject({ threadId: sessionOf(sessions[0]!.events) });
    const expected = deltaItems(lines);
    for (const session of sessions) {
      const thread = sessionOf(session.events)!;
      expect(textItems(session.events)).toEqual(expected.get(thread) ?? new Set());
    }
    expect(new Set(sessions.map((session) => sessionOf(session.events))).size).toBe(3);
    await hosts.dispose();
  });
});

describe('录制回放：进程退出后续接', () => {
  it('在跑轮次失败；新进程 thread/resume 同一 thread，只发新的一句', async () => {
    const lines = loadRecording('codex-recovery-1796131667437.jsonl', RECOVERY);
    const server = replayAppServer(lines);
    const hosts = new CodexHosts({ supervisor: server, env: {} });
    const signal = new AbortController().signal;
    const first = await hosts.run(turnOf('第一句', 'r', [], signal));
    expect(first.status).toBe('failed');
    expect(first.sessionId).toBe('opaque-2');
    const second = await hosts.run(turnOf('第二句', 'r', [], signal, first.sessionId));
    expect(second.status).toBe('completed');
    expect(server.processes).toHaveLength(2);
    expect(server.processes[1]!.requests.map((one) => one.method)).toEqual([
      'initialize',
      'initialized',
      'thread/resume',
      'turn/start',
    ]);
    expect(server.requestsOf('turn/start').map((one) => turnInputText(one.params))).toEqual([
      '第一句',
      '第二句',
    ]);
    await vi.waitFor(() => expect(server.processes[0]!.exited).toBe(true));
    await hosts.dispose();
  });
});
