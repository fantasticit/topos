/**
 * P3-C 回放契约：按脱敏录制（`codex-permission-recordings.ts` 摘录）回放 app-server，常驻宿主用缺省处理器，
 * 申请端口是假的平台端口。断言只看客户端发出的请求参数、对原生请求的答复（逐字节）、申请次数与撤回、
 * 执行记录，不看文案。
 */
import { describe, expect, it, vi } from 'vitest';

import type { ProviderEvent, ProviderResult, ProviderTurn } from '@/ports.js';
import { CodexHosts } from '@/providers/codex-thread.js';
import {
  codexPermissionReplay,
  codexRecordedRow,
  type CodexPermissionRecording,
} from '@test/fixtures/engine/codex-permission-recordings.js';
import {
  replayAppServer,
  type ClientMessage,
} from '@test/fixtures/engine/fake-codex-app-server.js';
import {
  fakePermissionPort,
  type FakePermissionPort,
} from '@test/fixtures/engine/fake-permission-port.js';

function replay(name: CodexPermissionRecording) {
  const server = replayAppServer(codexPermissionReplay(name));
  const hosts = new CodexHosts({ supervisor: server, env: {} });
  const port = fakePermissionPort();
  const controller = new AbortController();
  const events: ProviderEvent[] = [];
  const turn: ProviderTurn = {
    profile: {
      id: 'engine:codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      enabled: true,
      effort: 'low',
    },
    cwd: '/ws/replay',
    prompt: '写到工作区外',
    sessionKey: 'replay',
    access: { level: 'workspace-write' },
    permission: port,
    signal: controller.signal,
    async emit(event) {
      events.push(event);
    },
  };
  const result: Promise<ProviderResult> = hosts.run(turn);
  return { server, hosts, port, controller, result };
}

/** 第 n 条申请到达后按给定结局结算。 */
async function settleNth(
  port: FakePermissionPort,
  index: number,
  decision: Parameters<FakePermissionPort['asks'][number]['settle']>[0],
): Promise<void> {
  await vi.waitFor(() => expect(port.asks.length).toBeGreaterThan(index));
  port.asks[index]!.settle(decision);
}

function replies(server: ReturnType<typeof replayAppServer>): ClientMessage[] {
  return server.processes.flatMap((process) => process.replies);
}

/** 客户端发出的 `thread/start` 与录制里探针发的在档位三项上逐项相同。 */
function expectRecordedThreadStart(
  server: ReturnType<typeof replayAppServer>,
  name: CodexPermissionRecording,
  line: number,
): void {
  const recorded = (codexRecordedRow(name, line).data as ClientMessage).params!;
  const sent = server.requestsOf('thread/start')[0]!.params!;
  expect({
    sandbox: sent.sandbox,
    approvalPolicy: sent.approvalPolicy,
    approvalsReviewer: sent.approvalsReviewer,
  }).toEqual({
    sandbox: recorded.sandbox,
    approvalPolicy: recorded.approvalPolicy,
    approvalsReviewer: recorded.approvalsReviewer,
  });
}

describe('录制回放：审批往返', () => {
  it('允许一次（approval-…732324）：两次申请各一张卡，答复与录制逐字节相同，两条执行记录', async () => {
    const run = replay('accepted');
    await settleNth(run.port, 0, 'allowed-once');
    await settleNth(run.port, 1, 'allowed-once');
    expect((await run.result).status).toBe('completed');
    expectRecordedThreadStart(run.server, 'accepted', 7);
    expect(run.port.asks).toHaveLength(2);
    expect(run.port.asks.map((ask) => ask.request.category)).toEqual(['command', 'command']);
    expect(run.port.asks.map((ask) => ask.request.callId)).toEqual([
      '1:opaque-2:opaque-7',
      '1:opaque-2:opaque-12',
    ]);
    expect(replies(run.server).map((reply) => JSON.stringify(reply))).toEqual(
      [75, 88].map((line) => {
        const { id, result } = codexRecordedRow('accepted', line).data as ClientMessage;
        return JSON.stringify({ id, result });
      }),
    );
    await vi.waitFor(() =>
      expect(run.port.executions).toEqual([
        { ok: true, exitCode: 0 },
        { ok: true, exitCode: 0 },
      ]),
    );
    await run.hosts.dispose();
  });

  it('拒绝（approval-…752644）：答复与录制逐字节相同，回合照常完成，没有执行记录', async () => {
    const run = replay('declined');
    await settleNth(run.port, 0, 'rejected');
    await settleNth(run.port, 1, 'rejected');
    expect((await run.result).status).toBe('completed');
    expect(replies(run.server).map((reply) => JSON.stringify(reply))).toEqual(
      [76, 92].map((line) => {
        const { id, result } = codexRecordedRow('declined', line).data as ClientMessage;
        return JSON.stringify({ id, result });
      }),
    );
    expect(run.port.executions).toEqual([]);
    await run.hosts.dispose();
  });

  it('宿主取消（approval-…772555）：回 decline 而不是录制里中断回合的 cancel', async () => {
    const run = replay('cancelled');
    await settleNth(run.port, 0, 'cancelled');
    await run.result;
    const recorded = codexRecordedRow('cancelled', 70).data as ClientMessage;
    expect(recorded.result).toEqual({ decision: 'cancel' });
    expect(replies(run.server)).toEqual([{ id: 0, result: { decision: 'decline' } }]);
    await run.hosts.dispose();
  });

  it('重复（duplicate-…796554）：同一 id 只申请一次、只回复一次', async () => {
    const run = replay('duplicate');
    await settleNth(run.port, 0, 'rejected');
    expect((await run.result).status).toBe('completed');
    expect(run.port.asks).toHaveLength(1);
    expect(replies(run.server)).toEqual([{ id: 0, result: { decision: 'decline' } }]);
    await run.hosts.dispose();
  });

  it.each(['timeout', 'cancel'] as const)(
    '卡片挂着时停止本轮（%s）：先 interrupted 再 serverRequest/resolved，申请被撤回，不发回复',
    async (name) => {
      const run = replay(name);
      await vi.waitFor(() => expect(run.port.asks).toHaveLength(1));
      run.controller.abort();
      expect((await run.result).status).toBe('cancelled');
      await vi.waitFor(() => expect(run.port.asks[0]!.signal.aborted).toBe(true));
      expect(run.server.requestsOf('turn/interrupt')).toHaveLength(1);
      expect(replies(run.server)).toEqual([]);
      await run.hosts.dispose();
    },
  );
});
