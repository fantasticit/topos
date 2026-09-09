import type { ProcessRunner } from '@topos/core';
import { describe, expect, it, vi } from 'vitest';

import { memberDelegateFor, memberExecutionOf } from '@/agent-delegate.js';

const ok = (stdout: string) => ({
  exitCode: 0,
  stdout,
  stderr: '',
  timedOut: false,
  outputTruncated: false,
});

describe('外部 Agent 执行适配', () => {
  it('把 Agent 配置翻成可审计且不含命令与凭据的运行身份', () => {
    expect(
      memberExecutionOf({
        id: 'claude-developer',
        displayName: '开发',
        description: '开发',
        instructions: '实现任务',
        expert: 'developer',
        tools: [],
        runtime: {
          kind: 'local-cli',
          provider: 'claude-code',
          command: '/secret/location/claude',
        },
      }),
    ).toEqual({ kind: 'local-cli', provider: 'claude-code' });
  });

  it('Codex 以成员权限运行并提取最终回复', async () => {
    const calls: readonly string[][] = [];
    const mutableCalls = calls as string[][];
    const runner: ProcessRunner = {
      run: async ({ argv }) => {
        mutableCalls.push([...argv]);
        return ok(
          [
            JSON.stringify({ type: 'thread.started', thread_id: 't1' }),
            JSON.stringify({
              type: 'item.completed',
              item: { type: 'agent_message', text: '评审完成' },
            }),
          ].join('\n'),
        );
      },
    };
    const delegate = memberDelegateFor({
      profile: {
        id: 'codex-reviewer',
        displayName: 'Codex',
        description: '评审',
        instructions: '报告风险',
        expert: 'reviewer',
        tools: [],
        runtime: { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' },
      },
      runner,
      cwd: '/workspace',
      env: { PATH: '/bin' },
      fetcher: vi.fn(),
    });

    expect(delegate?.execution).toEqual({ kind: 'local-cli', provider: 'codex' });
    await expect(
      delegate?.({
        task: '检查改动',
        signal: new AbortController().signal,
        member: { name: '评审', expert: 'reviewer' },
        workItemId: 'w1',
      }),
    ).resolves.toBe('评审完成');
    expect(calls[0]).toEqual([
      '/opt/bin/codex',
      'exec',
      '--ephemeral',
      '--json',
      '-s',
      'read-only',
      '-C',
      '/workspace',
      '检查改动',
    ]);
  });

  it('A2A 先发现接口，再以 message/send 发送任务', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ name: 'Remote', url: 'https://127.0.0.1/a2a', capabilities: {} }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 'request',
            result: { kind: 'message', parts: [{ kind: 'text', text: '远程结果' }] },
          }),
          { status: 200 },
        ),
      );
    const delegate = memberDelegateFor({
      profile: {
        id: 'remote',
        displayName: 'Remote',
        description: '远程执行',
        instructions: '返回结论',
        expert: 'reviewer',
        tools: [],
        runtime: {
          kind: 'a2a',
          agentCardUrl: 'https://127.0.0.1/.well-known/agent-card.json',
          bearerTokenEnv: 'REMOTE_AGENT_TOKEN',
        },
      },
      runner: { run: vi.fn() },
      cwd: '/workspace',
      env: {},
      credentialEnv: { REMOTE_AGENT_TOKEN: 'secret-token' },
      fetcher,
    });

    await expect(
      delegate?.({
        task: '检查改动',
        signal: new AbortController().signal,
        member: { name: '评审', expert: 'reviewer' },
        workItemId: 'w1',
      }),
    ).resolves.toBe('远程结果');
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toMatchObject({
      method: 'message/send',
      params: { message: { role: 'user' } },
    });
    expect(fetcher.mock.calls[1]?.[1]?.headers).toMatchObject({
      authorization: 'Bearer secret-token',
    });
  });
});
