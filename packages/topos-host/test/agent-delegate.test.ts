import { describe, expect, it, vi } from 'vitest';

import { memberDelegateFor, memberExecutionOf, memberRuntimeLabelOf } from '@/agent-delegate.js';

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

/**
 * **本机命令行那条路只剩接线。**
 *
 * 执行整个交给 `@topos/plugin-external-agent` 的 provider（为什么、以及每一处的取舍
 * 写在 `member-external-delegate.ts` 的文件头）。因此这一层要守的只有两件事：按 provider
 * 取到那一份执行体并接成团队那一口，取不到时不许静默降级。
 *
 * 从前挂在这里的那一大批用例（argv 拼装、两家的档位与 `--add-dir`、正文不许溜进参数位、
 * 分片不带换行时的收尾）**不是被删掉，是搬了家**：判据落到了它们此刻真正生效的那一层
 * ——`member-external-delegate.test.ts`（档位、可达目录、进度、失败）与
 * `@topos/plugin-external-agent` 的 `providers/access.test.ts`（三家各自的参数）。
 * 正文那一条现在是结构性的：它走 stdin，不再经过 argv。
 */
describe('本机 Agent 的执行体接线', () => {
  const localProfile = {
    id: 'local-claude-code',
    displayName: 'Claude Code',
    description: '开发',
    instructions: '实现任务',
    expert: 'local-claude-code',
    tools: [],
    writable: true,
    runtime: { kind: 'local-cli', provider: 'claude-code', command: '/opt/bin/claude' },
  } as never;

  it('按 provider 取执行体，并把运行身份绑在同一个可调用体上', async () => {
    const run = vi.fn(async (turn: { emit: (event: unknown) => Promise<void> }) => {
      await turn.emit({ kind: 'text', text: '干完了' });
      return { status: 'completed' as const };
    });
    const delegate = memberDelegateFor({
      profile: localProfile,
      adapters: { claude: { run } as never },
      cwd: '/ws',
      env: {},
      fetcher: vi.fn(),
    });

    expect(delegate?.execution).toEqual({ kind: 'local-cli', provider: 'claude-code' });
    await expect(
      delegate?.({
        task: 't',
        signal: new AbortController().signal,
        member: { name: '开发', expert: 'local-claude-code', writable: true },
        workItemId: 'w-1',
      }),
    ).resolves.toBe('干完了');
    expect(run).toHaveBeenCalledOnce();
  });

  /*
   * **不静默降级。** 少了执行体就是这台机器上派不动这一位，而一个"什么都不做的执行体"
   * 会让工作项以一份空结论收场——那比明说更难查。
   */
  it('没有这一家的执行体时当场抛，不交一份空结论', () => {
    expect(() =>
      memberDelegateFor({
        profile: localProfile,
        adapters: {},
        cwd: '/ws',
        env: {},
        fetcher: vi.fn(),
      }),
    ).toThrow(/Claude Code/);
  });
});

/**
 * **名单上那句「谁在跑它」。** 它进的是团长的系统提示词，因此三件事都要钉住：
 *
 *  - **内置那一档不写**。内置是缺省形态，每行都挂一个「内置」只会把真正的例外
 *    （本机命令行、远程服务）淹掉。
 *  - **工作目录要说出来**。团长写工作项细节时要给出必读文件的路径，而那些路径的基准
 *    是成员那一侧的起点，不是工作区根——实测那次事故的另一半正是这个。
 *  - **命令路径一个字都不出现**。那是敏感部署细节，与 `memberExecutionOf` 同一条界线。
 */
describe('成员运行方式的那一句', () => {
  const profileWith = (overrides: Record<string, unknown>) =>
    ({
      id: 'x',
      displayName: 'x',
      description: 'x',
      instructions: 'x',
      expert: 'x',
      tools: [],
      writable: false,
      ...overrides,
    }) as never;

  it('内置运行时不写这一句', () => {
    expect(memberRuntimeLabelOf(profileWith({ runtime: { kind: 'topos' } }))).toBeUndefined();
  });

  it('远程服务只说是远程，不带地址', () => {
    expect(
      memberRuntimeLabelOf(
        profileWith({ runtime: { kind: 'a2a', agentCardUrl: 'https://127.0.0.1/a2a' } }),
      ),
    ).toBe('远程 Agent 服务');
  });

  it.each([
    ['claude-code', '本机 Claude Code'],
    ['codex', '本机 Codex'],
  ])('本机 %s 报出产品名，且不带命令路径', (provider, expected) => {
    const label = memberRuntimeLabelOf(
      profileWith({ runtime: { kind: 'local-cli', provider, command: '/secret/location/cli' } }),
    );

    expect(label).toBe(expected);
    expect(label).not.toContain('/secret/location');
  });

  it('配了工作目录就把它一并说出来', () => {
    expect(
      memberRuntimeLabelOf(
        profileWith({
          workdir: '/opt/code/project',
          runtime: { kind: 'local-cli', provider: 'claude-code', command: '/opt/bin/claude' },
        }),
      ),
    ).toBe('本机 Claude Code · /opt/code/project');
  });
});
