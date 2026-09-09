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
        writable: true,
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
        writable: true,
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
      // 派活的目录不一定是 Git 仓库；不带这一条时 Codex 直接拒绝启动（实测报错）。
      '--skip-git-repo-check',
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
        writable: true,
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

describe('本机 Agent 的过程看得见', () => {
  /*
   * **判据落在"进度真的从端口流出来了"**，不落在"我传了 onOutput"：后者在读者接错
   * 形状时照样绿，而那正是实测里唯一会出错的地方。
   */
  it('Claude Code 边跑边把进度交出来，最终回复照旧单独取', async () => {
    let argv: readonly string[] = [];
    const runner: ProcessRunner = {
      run: async (request) => {
        argv = request.argv;
        request.onOutput?.(
          `${JSON.stringify({
            type: 'assistant',
            message: {
              content: [{ type: 'tool_use', name: 'Read', input: { description: '读 README' } }],
            },
          })}\n`,
        );
        request.onOutput?.(
          `${JSON.stringify({ type: 'result', subtype: 'success', result: '看完了' })}\n`,
        );
        return ok('');
      },
    };
    const delegate = memberDelegateFor({
      profile: {
        id: 'local-claude-code',
        displayName: 'Claude Code',
        description: '开发',
        instructions: '实现任务',
        expert: 'local-claude-code',
        tools: [],
        writable: true,
        runtime: { kind: 'local-cli', provider: 'claude-code', command: '/opt/bin/claude' },
      },
      runner,
      cwd: '/ws',
      env: {},
      fetcher: vi.fn(),
    });
    const notes: string[] = [];

    const summary = await delegate?.({
      task: '看一眼 README',
      signal: new AbortController().signal,
      member: { name: '开发', expert: 'local-claude-code', writable: true },
      workItemId: 'w-1',
      onProgress: (note) => notes.push(note),
    });

    expect(notes).toEqual(['读 README']);
    expect(summary).toBe('看完了');
    // 一次性的 `json` 要等进程整个结束才有第一个字；这条路上一次运行可以跑三十分钟。
    expect(argv).toContain('stream-json');
  });

  it('跑完了没有结论时，把进程自己说的话带进错误里', async () => {
    const runner: ProcessRunner = {
      run: async () => ({ ...ok(''), stderr: 'Invalid API key · Please run /login' }),
    };
    const delegate = memberDelegateFor({
      profile: {
        id: 'local-claude-code',
        displayName: 'Claude Code',
        description: '开发',
        instructions: '实现任务',
        expert: 'local-claude-code',
        tools: [],
        writable: true,
        runtime: { kind: 'local-cli', provider: 'claude-code', command: '/opt/bin/claude' },
      },
      runner,
      cwd: '/ws',
      env: {},
      fetcher: vi.fn(),
    });

    await expect(
      delegate?.({
        task: 't',
        signal: new AbortController().signal,
        member: { name: '开发', expert: 'local-claude-code', writable: true },
        workItemId: 'w-1',
      }),
    ).rejects.toThrow(/login/);
  });
});

describe('运行时覆盖项落到命令行参数上', () => {
  const runnerOf = (out: string, argv: { value: readonly string[] }): ProcessRunner => ({
    run: async (request) => {
      argv.value = request.argv;
      request.onOutput?.(out);
      return ok('');
    },
  });

  function profileOf(provider: 'claude-code' | 'codex', overrides: Record<string, unknown>): never {
    return {
      id: `local-${provider}`,
      displayName: provider,
      description: '执行',
      instructions: '照做',
      expert: `local-${provider}`,
      tools: [],
      writable: true,
      ...overrides,
      runtime: { kind: 'local-cli', provider, command: `/opt/bin/${provider}` },
    } as never;
  }

  const input = {
    task: 't',
    signal: new AbortController().signal,
    member: { name: '成员', expert: 'x', writable: true },
    workItemId: 'w-1',
  };

  it('Claude Code 用 --model 与 --effort', async () => {
    const argv = { value: [] as readonly string[] };
    const delegate = memberDelegateFor({
      profile: profileOf('claude-code', { model: 'opus', effort: 'xhigh' }),
      runner: runnerOf(`${JSON.stringify({ type: 'result', result: '好了' })}\n`, argv),
      cwd: '/ws',
      env: {},
      fetcher: vi.fn(),
    });

    await delegate?.(input);

    expect(argv.value).toContain('--model');
    expect(argv.value[argv.value.indexOf('--model') + 1]).toBe('opus');
    expect(argv.value[argv.value.indexOf('--effort') + 1]).toBe('xhigh');
  });

  it('Codex 用 -m 与 -c model_reasoning_effort', async () => {
    const argv = { value: [] as readonly string[] };
    const delegate = memberDelegateFor({
      profile: profileOf('codex', { model: 'gpt-5-codex', effort: 'high' }),
      runner: runnerOf(
        `${JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '好了' } })}\n`,
        argv,
      ),
      cwd: '/ws',
      env: {},
      fetcher: vi.fn(),
    });

    await delegate?.(input);

    expect(argv.value[argv.value.indexOf('-m') + 1]).toBe('gpt-5-codex');
    expect(argv.value).toContain('model_reasoning_effort=high');
  });

  /*
   * **没写就一个参数都不加**。传一个空值等于替用户做主，而命令行自己那份配置
   * 才是他此前设好的东西。
   */
  it('没有覆盖项时一个参数都不加', async () => {
    const argv = { value: [] as readonly string[] };
    const delegate = memberDelegateFor({
      profile: profileOf('claude-code', {}),
      runner: runnerOf(`${JSON.stringify({ type: 'result', result: '好了' })}\n`, argv),
      cwd: '/ws',
      env: {},
      fetcher: vi.fn(),
    });

    await delegate?.(input);

    expect(argv.value).not.toContain('--model');
    expect(argv.value).not.toContain('--effort');
  });
});

describe('工作目录真的落到子进程上', () => {
  const seen = { argv: [] as readonly string[], cwd: '' };
  const runner: ProcessRunner = {
    run: async (request) => {
      seen.argv = request.argv;
      seen.cwd = request.cwd;
      request.onOutput?.(`${JSON.stringify({ type: 'result', result: '好了' })}\n`);
      return ok('');
    },
  };
  const input = {
    task: 't',
    signal: new AbortController().signal,
    member: { name: '成员', expert: 'x', writable: true },
    workItemId: 'w-1',
  };

  function delegateFor(overrides: Record<string, unknown>) {
    return memberDelegateFor({
      profile: {
        id: 'local-claude-code',
        displayName: 'Claude Code',
        description: '编码',
        instructions: '照做',
        expert: 'local-claude-code',
        tools: [],
        writable: true,
        ...overrides,
        runtime: { kind: 'local-cli', provider: 'claude-code', command: '/opt/bin/claude' },
      },
      runner,
      cwd: '/ws',
      env: {},
      fetcher: vi.fn(),
    } as never);
  }

  /*
   * **判据是子进程真的起在那个目录里**，不是"argv 里有那个字符串"。
   * 被拒的那两次正是命令行自己在拦 cwd 之外——这一格改的就是 cwd。
   */
  it('配了工作目录就在那儿起进程，并把工作区根加进可达目录', async () => {
    await delegateFor({ workdir: '/srv/code/project' })?.(input);

    expect(seen.cwd).toBe('/srv/code/project');
    expect(seen.argv[seen.argv.indexOf('--add-dir') + 1]).toBe('/ws');
  });

  it('没配就沿用工作区根，且不追加可达目录', async () => {
    await delegateFor({})?.(input);

    expect(seen.cwd).toBe('/ws');
    expect(seen.argv).not.toContain('--add-dir');
  });

  it('Codex 用 -C 指到工作目录', async () => {
    const codex = memberDelegateFor({
      profile: {
        id: 'local-codex',
        displayName: 'Codex',
        description: '编码',
        instructions: '照做',
        expert: 'local-codex',
        tools: [],
        writable: true,
        workdir: '/srv/code/project',
        runtime: { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' },
      },
      runner: {
        run: async (request: Parameters<ProcessRunner['run']>[0]) => {
          seen.argv = request.argv;
          seen.cwd = request.cwd;
          request.onOutput?.(
            `${JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '好了' } })}\n`,
          );
          return ok('');
        },
      },
      cwd: '/ws',
      env: {},
      fetcher: vi.fn(),
    } as never);

    await codex?.(input);

    expect(seen.cwd).toBe('/srv/code/project');
    expect(seen.argv[seen.argv.indexOf('-C') + 1]).toBe('/srv/code/project');
  });
});

describe('额外可访问目录与 Codex 的信任目录', () => {
  const seen = { argv: [] as readonly string[], cwd: '' };
  const claudeRunner: ProcessRunner = {
    run: async (request) => {
      seen.argv = request.argv;
      seen.cwd = request.cwd;
      request.onOutput?.(`${JSON.stringify({ type: 'result', result: '好了' })}\n`);
      return ok('');
    },
  };
  const codexRunner: ProcessRunner = {
    run: async (request) => {
      seen.argv = request.argv;
      seen.cwd = request.cwd;
      request.onOutput?.(
        `${JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '好了' } })}\n`,
      );
      return ok('');
    },
  };
  const input = {
    task: 't',
    signal: new AbortController().signal,
    member: { name: '成员', expert: 'x', writable: true },
    workItemId: 'w-1',
  };

  function delegateFor(provider: 'claude-code' | 'codex', overrides: Record<string, unknown>) {
    return memberDelegateFor({
      profile: {
        id: `local-${provider}`,
        displayName: provider,
        description: '执行',
        instructions: '照做',
        expert: `local-${provider}`,
        tools: [],
        writable: true,
        ...overrides,
        runtime: { kind: 'local-cli', provider, command: `/opt/bin/${provider}` },
      },
      runner: provider === 'codex' ? codexRunner : claudeRunner,
      cwd: '/ws',
      env: {},
      fetcher: vi.fn(),
    } as never);
  }

  function dirsIn(argv: readonly string[]): readonly string[] {
    return argv.flatMap((one, index) => (one === '--add-dir' ? [argv[index + 1] ?? ''] : []));
  }

  /*
   * **实测事故**：一次任务同时要读代码仓和一个放在别处的 pptx，成员两个都够不着，
   * 四个工作项全部卡在第 1 步。一个工作目录不够——要的是一份可达目录清单。
   */
  it('Claude Code 把工作区根与每个额外目录都加进可达目录', async () => {
    await delegateFor('claude-code', {
      workdir: '/srv/code/project',
      extraDirs: ['/srv/assets', '/srv/docs'],
    })?.(input);

    expect(dirsIn(seen.argv)).toEqual(['/ws', '/srv/assets', '/srv/docs']);
  });

  it('Codex 同样逐个加，且带上跳过 Git 仓库检查', async () => {
    await delegateFor('codex', {
      workdir: '/srv/code/project',
      extraDirs: ['/srv/assets'],
    })?.(input);

    expect(dirsIn(seen.argv)).toEqual(['/ws', '/srv/assets']);
    /*
     * 实测报错：`Not inside a trusted directory and --skip-git-repo-check was not specified`。
     * 派活的目录不一定是 Git 仓库（资料目录、素材目录都不是），这条不该由用户去踩。
     */
    expect(seen.argv).toContain('--skip-git-repo-check');
  });

  it('工作目录就是工作区根时，不重复把它加一遍', async () => {
    await delegateFor('claude-code', { extraDirs: ['/srv/assets'] })?.(input);

    expect(dirsIn(seen.argv)).toEqual(['/srv/assets']);
  });

  it('一个额外目录都没有且不换工作目录时，一个 --add-dir 都不加', async () => {
    await delegateFor('claude-code', {})?.(input);

    expect(seen.argv).not.toContain('--add-dir');
  });

  /*
   * **实测诉求**：成员要能起容器、跑包管理器、开端口。这些不是文件读写，而命令行自己的
   * 权限模型会拦下它们——在"不弹窗"之下，一次拦下就等于一次拒绝。
   *
   * 判据落在**真的传出去的那个档位值**上：这一档的全部作用就是换掉那一个参数。
   */
  it('放开档位下两家各自换成不再逐条拦命令的那一档', async () => {
    await delegateFor('claude-code', { access: 'unrestricted' })?.(input);
    const claudeMode = seen.argv[seen.argv.indexOf('--permission-mode') + 1];

    await delegateFor('codex', { access: 'unrestricted' })?.(input);
    const codexMode = seen.argv[seen.argv.indexOf('-s') + 1];

    expect([claudeMode, codexMode]).toEqual(['bypassPermissions', 'danger-full-access']);
  });

  it('不写这一格时，两家的档位与从前逐字相同', async () => {
    await delegateFor('claude-code', {})?.(input);
    const claudeMode = seen.argv[seen.argv.indexOf('--permission-mode') + 1];

    await delegateFor('codex', {})?.(input);
    const codexMode = seen.argv[seen.argv.indexOf('-s') + 1];

    expect([claudeMode, codexMode]).toEqual(['acceptEdits', 'workspace-write']);
  });
});
