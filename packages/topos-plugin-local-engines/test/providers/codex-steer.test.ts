/**
 * **Codex 常驻会话的插话（U08）**：这一轮在跑时，插话经 `turn/steer` 交给同一轮；程序不认这个方法
 * （旧版本）即答不收，由平台退回排队。假 app-server 对未知方法按 JSON-RPC「方法不存在」应答。
 */
import { describe, expect, it, vi } from 'vitest';

import type { ProviderEvent, ProviderSteerPort, ProviderTurn } from '@/ports.js';
import { CodexHosts } from '@/providers/codex-thread.js';
import {
  fakeAppServer,
  type FakeAppServer,
  type FakeAppServerScript,
} from '@test/fixtures/engine/fake-codex-app-server.js';

function steerPort() {
  let deliver: ((text: string) => Promise<boolean>) | undefined;
  const port: ProviderSteerPort = {
    bind(next) {
      deliver = next;
      return () => {
        if (deliver === next) {
          deliver = undefined;
        }
      };
    },
  };
  return { port, deliver: (text: string) => deliver?.(text) ?? Promise.resolve(false) };
}

function turnOf(steer: ProviderSteerPort, events: ProviderEvent[]): ProviderTurn {
  return {
    profile: {
      id: 'engine:codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      enabled: true,
      effort: 'low',
    },
    cwd: '/ws/a',
    prompt: '改文档',
    sessionKey: 'a',
    access: { level: 'workspace-write' },
    signal: new AbortController().signal,
    steer,
    async emit(event) {
      events.push(event);
    },
  };
}

function hostsOf(script: FakeAppServerScript): { server: FakeAppServer; hosts: CodexHosts } {
  const server = fakeAppServer({ hold: true, ...script });
  const hosts = new CodexHosts({
    supervisor: server,
    env: {},
    serverRequests: async () => ({ result: { decision: 'decline' } }),
  });
  return { server, hosts };
}

async function started(server: FakeAppServer) {
  await vi.waitFor(() => expect(server.processes[0]?.turns).toHaveLength(1));
  return { process: server.processes[0]!, turn: server.processes[0]!.turns[0]! };
}

describe('Codex 插话', () => {
  it('这一轮在跑时插的话经 turn/steer 交给同一轮（带本轮标识）；收场后不再收', async () => {
    const { server, hosts } = hostsOf({
      onRequest(process, message) {
        if (message.method !== 'turn/steer') {
          return false;
        }
        process.launch.stdout(
          new TextEncoder().encode(
            `${JSON.stringify({ id: message.id, result: { turnId: message.params?.expectedTurnId } })}\n`,
          ),
        );
        return true;
      },
    });
    const steer = steerPort();
    const result = hosts.run(turnOf(steer.port, []));
    const { process, turn } = await started(server);

    await expect(steer.deliver('只改 docs 目录')).resolves.toBe(true);
    expect(server.requestsOf('turn/steer').map((one) => one.params)).toEqual([
      {
        threadId: turn.threadId,
        expectedTurnId: turn.turnId,
        input: [{ type: 'text', text: '只改 docs 目录' }],
      },
    ]);

    process.complete(turn.threadId, turn.turnId, 'completed', '好');
    expect((await result).status).toBe('completed');
    await expect(steer.deliver('晚了')).resolves.toBe(false);
    expect(server.requestsOf('turn/steer')).toHaveLength(1);
    await hosts.dispose();
  });

  it('程序不认 turn/steer（旧版本）：答不收，本轮照常进行', async () => {
    const { server, hosts } = hostsOf({});
    const steer = steerPort();
    const result = hosts.run(turnOf(steer.port, []));
    const { process, turn } = await started(server);

    await expect(steer.deliver('换个方向')).rejects.toThrow();
    process.complete(turn.threadId, turn.turnId, 'completed', '好');
    expect((await result).status).toBe('completed');
    await hosts.dispose();
  });
});
