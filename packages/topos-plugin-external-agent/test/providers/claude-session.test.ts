/**
 * P2-4：Claude Code 引擎会话每会话一个持久 Query。
 *
 * 真实的 Claude Agent SDK（已装 0.3.333）跑在线协议层的假进程上（`fake-claude-cli.ts`），所以
 * 「SDK 怎么拼参数、怎么发控制请求、resume 怎么带」都是 SDK 自己的行为，不是本用例的假设。
 */
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import type { ExternalAccess, ProviderEvent, ProviderTurn } from '@/ports.js';
import { createClaudeAdapter } from '@/providers/claude.js';
import { CLAUDE_SESSION_IDLE_MS, ClaudeSessions } from '@/providers/claude-session.js';
import {
  fakeClaudeCli,
  flagValue,
  replyTurn,
  resultMessage,
} from '@test/fixtures/engine/fake-claude-cli.js';

const SESSION = '0b6c9f1e-1111-4222-8333-944455556666';
const claude = externalEngineOf('claude-cli')!;
const cwd = tmpdir();

function engineTurn(
  overrides: Partial<ProviderTurn> = {},
): ProviderTurn & { readonly events: ProviderEvent[] } {
  const events: ProviderEvent[] = [];
  return {
    profile: engineProfile(claude, 'claude-opus-4-8'),
    cwd,
    prompt: '',
    preparePrompt: async () => `第 ${String(events.length)} 句`,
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

const answering = () =>
  fakeClaudeCli({
    onUser: (process) => replyTurn(process, SESSION, '好'),
  });

const sessionLaunches = (cli: ReturnType<typeof fakeClaudeCli>) =>
  cli.launches.filter((launch) => launch.args.includes('--input-format'));

describe('Claude Code 引擎会话：每会话一个持久 Query', () => {
  it('同一会话三轮只起一个进程，每轮只送出这一句新输入', async () => {
    const cli = answering();
    const adapter = createClaudeAdapter(cli, {});
    const results = [];
    let sessionId: string | undefined;
    for (let round = 0; round < 3; round++) {
      const turn = engineTurn(sessionId === undefined ? {} : { sessionId });
      const result = await adapter.run(turn);
      results.push(result);
      sessionId = result.sessionId;
    }
    await adapter.dispose?.();
    expect(results.map((result) => result.status)).toEqual(['completed', 'completed', 'completed']);
    expect(results.map((result) => result.sessionId)).toEqual([SESSION, SESSION, SESSION]);
    expect(sessionLaunches(cli)).toHaveLength(1);
    expect(cli.processes[0]!.userMessages).toHaveLength(3);
    expect(cli.launches[0]!.command).toBe('claude');
  });

  it('中断只打本轮：进程不停，下一句在同一进程里继续', async () => {
    const cli = fakeClaudeCli({
      onUser: (process) => {
        if (process.userMessages.length > 1) {
          replyTurn(process, SESSION, '好');
        }
      },
      onControl: (process, request) => {
        if (request.subtype === 'interrupt') {
          queueMicrotask(() => process.send(resultMessage(SESSION, 'error_during_execution')));
        }
        return undefined;
      },
    });
    const adapter = createClaudeAdapter(cli, {});
    const controller = new AbortController();
    const first = adapter.run(engineTurn({ signal: controller.signal }));
    await vi.waitFor(() => expect(cli.processes[0]?.userMessages).toHaveLength(1));
    controller.abort();
    expect((await first).status).toBe('cancelled');
    const process = cli.processes[0]!;
    expect(process.controls.some((request) => request.subtype === 'interrupt')).toBe(true);
    expect(process.exited).toBe(false);
    const second = await adapter.run(engineTurn({ sessionId: SESSION }));
    await adapter.dispose?.();
    expect(second.status).toBe('completed');
    expect(sessionLaunches(cli)).toHaveLength(1);
    expect(process.userMessages).toHaveLength(2);
  });

  it('进程意外退出：本轮失败；下一句新起进程并 resume 原会话，不重放上一句', async () => {
    const cli = fakeClaudeCli({
      onUser: (process) => {
        if (cli.processes.length === 1 && process.userMessages.length === 2) {
          process.send({
            type: 'system',
            subtype: 'init',
            session_id: SESSION,
          });
          process.crash(1);
          return;
        }
        replyTurn(process, SESSION, '好');
      },
    });
    const adapter = createClaudeAdapter(cli, {});
    const first = await adapter.run(engineTurn());
    const crashed = await adapter.run(engineTurn({ sessionId: SESSION }));
    const resumed = await adapter.run(engineTurn({ sessionId: SESSION }));
    await adapter.dispose?.();
    expect(first.status).toBe('completed');
    expect(crashed.status).toBe('failed');
    expect(resumed.status).toBe('completed');
    const launches = sessionLaunches(cli);
    expect(launches).toHaveLength(2);
    expect(flagValue(launches[0]!.args, '--resume')).toBeUndefined();
    expect(flagValue(launches[1]!.args, '--resume')).toBe(SESSION);
    expect(cli.processes[1]!.userMessages).toHaveLength(1);
  });

  it('续接失败（实测：只给一条错误终态就退出）且能重建上下文：不带 resume 新建原生会话，各送一次', async () => {
    const cli = fakeClaudeCli({
      onUser: (process) => {
        if (flagValue(process.launch.args, '--resume') !== undefined) {
          // 摘录自 `claude-session-smoke-1796146510068.jsonl` 第 12–13 行（冒烟 S4）：没有 system/init，
          // 第一条也是唯一一条消息就是带 `errors` 的错误终态，随后进程退出。
          process.send(resultMessage(SESSION, 'error_during_execution'));
          process.crash(1);
          return;
        }
        replyTurn(process, 'fresh-session', '好');
      },
    });
    const adapter = createClaudeAdapter(cli, {});
    const continuity: string[] = [];
    const turn = engineTurn({
      sessionId: SESSION,
      canRebuildContext: true,
      preparePrompt: async (session) => {
        continuity.push(session.continuity);
        return '上下文';
      },
    });
    const result = await adapter.run(turn);
    await adapter.dispose?.();
    expect(result.status).toBe('completed');
    expect(result.sessionId).toBe('fresh-session');
    expect(continuity).toEqual(['unknown', 'fresh']);
    expect(cli.processes.map((process) => process.userMessages.length)).toEqual([1, 1]);
    expect(
      turn.events.some(
        (event) =>
          event.kind === 'observation' &&
          (event.data as { type?: unknown }).type === 'continuity-fallback',
      ),
    ).toBe(true);
  });

  it('续接后已经开始处理再失败：不新建、不重送这一句', async () => {
    const cli = fakeClaudeCli({
      onUser: (process) => {
        process.send({ type: 'system', subtype: 'init', session_id: SESSION });
        process.send(resultMessage(SESSION, 'error_during_execution'));
      },
    });
    const adapter = createClaudeAdapter(cli, {});
    const result = await adapter.run(engineTurn({ sessionId: SESSION, canRebuildContext: true }));
    await adapter.dispose?.();
    expect(result.status).toBe('failed');
    expect(sessionLaunches(cli)).toHaveLength(1);
    expect(cli.processes[0]!.userMessages).toHaveLength(1);
  });

  it('平台拒绝启动：原始错误（带拒绝码）原样抛出，交给任务执行分类', async () => {
    const denial = Object.assign(new Error('denied'), { code: 'executable-mismatch' });
    const adapter = createClaudeAdapter(fakeClaudeCli({ launchError: denial }), {});
    await expect(adapter.run(engineTurn())).rejects.toBe(denial);
    await adapter.dispose?.();
  });

  it('档位变了：带 resume 换一个新档位的进程；只有完全放行才带跳过权限的开关', async () => {
    const cli = answering();
    const adapter = createClaudeAdapter(cli, {});
    await adapter.run(engineTurn());
    await adapter.run(engineTurn({ sessionId: SESSION, access: { level: 'full' } }));
    await adapter.dispose?.();
    const [ask, full] = sessionLaunches(cli);
    expect(flagValue(ask!.args, '--permission-mode')).toBe('acceptEdits');
    expect(ask!.args).not.toContain('--allow-dangerously-skip-permissions');
    expect(flagValue(full!.args, '--permission-mode')).toBe('bypassPermissions');
    expect(full!.args).toContain('--allow-dangerously-skip-permissions');
    expect(flagValue(full!.args, '--resume')).toBe(SESSION);
    expect(cli.processes[0]!.exited).toBe(true);
  });

  it('空闲 10 分钟关闭进程；下一句带 resume 续接', async () => {
    const pending: { delay: number; run: () => void; cleared: boolean }[] = [];
    const timers = {
      setTimeout(run: () => void, delay: number) {
        const handle = { delay, run, cleared: false };
        pending.push(handle);
        return handle;
      },
      clearTimeout(handle: unknown) {
        (handle as { cleared: boolean }).cleared = true;
      },
    };
    const cli = answering();
    const sessions = new ClaudeSessions({ supervisor: cli, env: {}, timers });
    await sessions.run(engineTurn());
    const idle = pending.filter((handle) => !handle.cleared);
    expect(idle.map((handle) => handle.delay)).toEqual([CLAUDE_SESSION_IDLE_MS]);
    expect(CLAUDE_SESSION_IDLE_MS).toBe(10 * 60_000);
    idle[0]!.run();
    await vi.waitFor(() => expect(cli.processes[0]!.exited).toBe(true));
    const next = await sessions.run(engineTurn({ sessionId: SESSION }));
    await sessions.dispose();
    expect(next.status).toBe('completed');
    expect(flagValue(sessionLaunches(cli)[1]!.args, '--resume')).toBe(SESSION);
  });

  it('摘要轮次与没有会话键的轮次仍走每轮一个 `-p` 进程的旧路径', async () => {
    const cli = fakeClaudeCli({ launchError: new Error('stop') });
    const adapter = createClaudeAdapter(cli, {});
    const keyed = engineTurn();
    const plain: { sessionKey?: string } & ProviderTurn = { ...keyed };
    delete plain.sessionKey;
    await expect(adapter.run(plain)).rejects.toThrow('stop');
    await expect(adapter.run({ ...keyed, purpose: 'summary' })).rejects.toThrow('stop');
    await adapter.dispose?.();
    expect(cli.launches.map((launch) => launch.args[0])).toEqual(['-p', '-p']);
  });
});

interface Permissions {
  readonly fixedPrefixes: readonly (readonly string[])[];
  readonly allowTrailing: boolean;
  readonly maxCount: number;
  readonly maxBytes: number;
}

async function runtimePermissions(): Promise<Permissions> {
  const manifest = JSON.parse(await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8'))
    .toposPlugin as {
    readonly runtime: {
      readonly nativeCapabilities: readonly {
        readonly requestId: string;
        readonly executables: readonly {
          readonly id: string;
          readonly permissions: { readonly args: Permissions };
        }[];
      }[];
    };
  };
  const request = manifest.runtime.nativeCapabilities.find(
    (one) => one.requestId === 'external-task-runtime',
  );
  return request!.executables.find((one) => one.id === 'claude')!.permissions.args;
}

/** 与平台 `process-policy-broker.ts` 的 `argsAllowed` 同一判据。 */
function argsAllowed(args: readonly string[], policy: Permissions): boolean {
  const bytes = args.reduce((total, value) => total + Buffer.byteLength(value), 0);
  return (
    args.length <= policy.maxCount &&
    bytes <= policy.maxBytes &&
    policy.fixedPrefixes.some(
      (prefix) =>
        (policy.allowTrailing || prefix.length === args.length) &&
        prefix.every((part, index) => args[index] === part),
    )
  );
}

describe('清单：SDK 拼出的启动参数落在执行请求的前缀内', () => {
  const accesses: ExternalAccess[] = [
    { level: 'workspace-write' },
    { level: 'workspace-write', nativeReview: true },
    { level: 'full', extraDirs: [cwd] },
  ];
  for (const access of accesses) {
    it(`${access.level}${access.nativeReview ? '（自动）' : ''}：带模型、思考档位与 resume 也放行`, async () => {
      const cli = answering();
      const adapter = createClaudeAdapter(cli, {});
      await adapter.run(
        engineTurn({
          access,
          sessionId: SESSION,
          profile: { ...engineProfile(claude, 'claude-opus-4-8'), effort: 'high' },
        }),
      );
      await adapter.dispose?.();
      const [launch] = sessionLaunches(cli);
      expect(argsAllowed(launch!.args, await runtimePermissions())).toBe(true);
      expect(flagValue(launch!.args, '--model')).toBe('claude-opus-4-8');
      expect(flagValue(launch!.args, '--permission-prompts')).toBe('none');
    });
  }
});
