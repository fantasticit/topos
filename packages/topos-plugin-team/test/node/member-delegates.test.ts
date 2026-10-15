/**
 * **成员由谁执行**（自宿主 `agent-delegate.test.ts` / `member-external-task.test.ts` 迁入，硬切 C6-4）。
 *
 * 本机命令行这一档经成员运行时槽（G7）交给贡献了 `local-cli` 的插件；远程 A2A 由本插件自己发请求。
 * 守的几件事：运行身份可审计且不含命令与凭据、权限档位与可达目录如实带过去、槽里没有或有两个
 * 执行者时不静默降级、失败时把执行者自己说的话（尾巴）带出来、成员名与产品名分开两格。
 */
import { describe, expect, it, vi } from 'vitest';

import type { AgentProfile } from '@/agent-profile';
import {
  memberDelegateFor,
  memberExecutionOf,
  memberRuntimeLabelOf,
} from '@/node/member-delegates';
import {
  MEMBER_RUNTIMES_SLOT,
  memberRuntimeContribution,
  memberRuntimeOf,
  type MemberRuntimeTask,
} from '@/member-runtimes';

function profileOf(overrides: Partial<AgentProfile> = {}): AgentProfile {
  return {
    id: 'local-claude-code',
    displayName: 'Claude Code',
    description: '开发',
    instructions: '实现任务',
    expert: 'local-claude-code',
    tools: [],
    writable: true,
    runtime: { kind: 'local-cli', provider: 'claude', command: '/opt/bin/claude' },
    ...overrides,
  } as AgentProfile;
}

function slotsWith(
  ...owners: readonly { id: string; run: (task: MemberRuntimeTask) => unknown }[]
) {
  return {
    consumers: (id: string) =>
      id !== MEMBER_RUNTIMES_SLOT
        ? []
        : owners.map((owner) => ({
            owner: { id: owner.id },
            value: () =>
              memberRuntimeContribution({
                kind: 'local-cli',
                run: async (task) => owner.run(task) as never,
              }),
          })),
  };
}

async function run(
  options: {
    profile?: AgentProfile;
    writable?: boolean;
    outcome?: { text?: string; status?: string; error?: string };
    slots?: ReturnType<typeof slotsWith>;
  } = {},
) {
  const calls: MemberRuntimeTask[] = [];
  const slots =
    options.slots ??
    slotsWith({
      id: '@fixture/runtime',
      run: (task) => {
        calls.push(task);
        return {
          status: options.outcome?.status ?? 'completed',
          text: options.outcome?.text ?? '干完了',
          ...(options.outcome?.error === undefined ? {} : { error: options.outcome.error }),
        };
      },
    });
  const delegate = memberDelegateFor({
    profile: options.profile ?? profileOf(),
    cwd: '/ws',
    env: {},
    fetcher: vi.fn(),
    slots,
    sessionId: 's1',
    workspaceId: 'w1',
  });
  try {
    const summary = await delegate?.({
      task: '把 README 读一遍',
      signal: new AbortController().signal,
      member: { name: '开发', expert: 'local-claude-code', writable: options.writable ?? true },
      workItemId: 'w-1',
    });
    return { delegate, summary, request: calls[0], failed: undefined };
  } catch (failed) {
    return { delegate, summary: undefined, request: calls[0], failed };
  }
}

describe('运行身份', () => {
  it('把 Agent 配置翻成可审计且不含命令与凭据的运行身份', () => {
    expect(memberExecutionOf(profileOf())).toEqual({ kind: 'local-cli', provider: 'claude' });
  });

  it('内置运行方式不需要执行体', () => {
    expect(
      memberDelegateFor({
        profile: profileOf({ runtime: { kind: 'topos' } } as Partial<AgentProfile>),
        cwd: '/ws',
        env: {},
        fetcher: vi.fn(),
      }),
    ).toBeUndefined();
  });
});

describe('本机命令行经成员运行时槽执行', () => {
  it('交给贡献了 local-cli 的插件，运行身份绑在同一个可调用体上', async () => {
    const { delegate, summary, request } = await run();

    expect(delegate?.execution).toEqual({ kind: 'local-cli', provider: 'claude' });
    expect(summary).toBe('干完了');
    expect(request?.text).toBe('把 README 读一遍');
    expect(request?.profile).toMatchObject({ provider: 'claude', command: '/opt/bin/claude' });
    expect({ session: request?.sessionId, workspace: request?.workspaceId }).toEqual({
      session: 's1',
      workspace: 'w1',
    });
    // 归并键是这件活的工作项标识：运行时的过程帧据它并入这位成员的卡片。
    expect(request?.correlationKey).toBe('w-1');
  });

  it('过程条目只收这件活自己的：归并键对不上的一条都不进这位成员的卡', async () => {
    const received: unknown[] = [];
    const delegate = memberDelegateFor({
      profile: profileOf(),
      cwd: '/ws',
      env: {},
      fetcher: vi.fn(),
      slots: slotsWith({
        id: '@fixture/runtime',
        run: (task) => {
          task.onActivity?.({
            key: task.correlationKey ?? '',
            entry: { kind: 'status', text: '自己的', level: 'info' },
          });
          task.onActivity?.({
            key: 'w-other',
            entry: { kind: 'status', text: '别人的', level: 'info' },
          });
          return { status: 'completed', text: '干完了' };
        },
      }),
      sessionId: 's1',
      workspaceId: 'w1',
    });

    await delegate?.({
      task: '把 README 读一遍',
      signal: new AbortController().signal,
      member: { name: '开发', expert: 'local-claude-code', writable: true },
      workItemId: 'w-1',
      onActivity: (entry) => received.push(entry),
    });

    expect(received).toEqual([{ kind: 'status', text: '自己的', level: 'info' }]);
  });

  it('只读成员按只读档派活；完全放行只认档案上的显式授权', async () => {
    expect((await run({ writable: false })).request?.access.level).toBe('read-only');
    expect((await run()).request?.access.level).toBe('workspace-write');
    expect(
      (await run({ profile: profileOf({ access: 'unrestricted' } as Partial<AgentProfile>) }))
        .request?.access.level,
    ).toBe('full');
  });

  it('换了工作目录时工作区根仍够得着', async () => {
    const { request } = await run({
      profile: profileOf({ workdir: '/repo', extraDirs: ['/data'] } as Partial<AgentProfile>),
    });

    expect(request?.project).toBe('/repo');
    expect(request?.access.extraDirs).toEqual(['/ws', '/data']);
  });

  it('成员名与产品名分开两格，不互相顶替', async () => {
    const { request } = await run();

    expect(request?.member).toBe('开发');
    expect(request?.profile.displayName).toBe('Claude Code');
  });

  it('任务没跑成时把它自己说的话带出来；原文过长时留的是尾巴', async () => {
    const short = await run({
      outcome: { status: 'failed', error: 'Credit balance is too low', text: '' },
    });
    expect(String(short.failed)).toContain('Credit balance is too low');
    expect(String(short.failed)).toContain('Claude Code');

    const banner = 'Claude Code CLI v1.2.3 starting up. '.repeat(40);
    const long = await run({
      outcome: { status: 'failed', error: `${banner}Invalid API key · 请先登录`, text: '' },
    });
    expect(String(long.failed)).toContain('Invalid API key');
    expect(String(long.failed)).toContain('…');
  });

  it('跑完了却一个字都没交回，算失败而不是交一份空结论', async () => {
    expect(String((await run({ outcome: { text: '' } })).failed)).toContain('Claude Code');
  });

  it('槽里没有执行者时当场失败并说清原因，不交一份空结论、不退回别的执行方式', async () => {
    const { failed, summary } = await run({ slots: slotsWith() });

    expect(summary).toBeUndefined();
    expect(String(failed)).toContain('Claude Code');
  });

  it('同一运行方式有两个执行者时一个都不选（fail-closed），点名是哪两家', async () => {
    const used = vi.fn(() => ({ status: 'completed', text: '不该到这里' }));
    const { failed } = await run({
      slots: slotsWith({ id: '@fixture/a', run: used }, { id: '@fixture/b', run: used }),
    });

    expect(used).not.toHaveBeenCalled();
    expect(String(failed)).toContain('@fixture/a');
    expect(String(failed)).toContain('@fixture/b');
  });
});

describe('成员运行时槽的查找', () => {
  it('只认 kind 相同、形状合法的贡献', () => {
    const leases = [
      { owner: { id: 'x' }, value: () => ({ kind: 'local-cli' }) },
      {
        owner: { id: 'y' },
        value: () => memberRuntimeContribution({ kind: 'other', run: vi.fn() }),
      },
    ];

    expect(memberRuntimeOf(leases, 'local-cli')).toEqual({ status: 'missing' });
  });
});

describe('远程 A2A', () => {
  it('先发现接口，再以 message/send 发送任务，凭据只走请求头', async () => {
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
      profile: profileOf({
        id: 'remote',
        runtime: {
          kind: 'a2a',
          agentCardUrl: 'https://127.0.0.1/.well-known/agent-card.json',
          bearerTokenEnv: 'REMOTE_AGENT_TOKEN',
        },
      } as Partial<AgentProfile>),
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

describe('名单上那句「谁在跑它」', () => {
  it('内置不写；远程只说是远程；本机报产品名与工作目录，不带命令路径', () => {
    expect(
      memberRuntimeLabelOf(profileOf({ runtime: { kind: 'topos' } } as Partial<AgentProfile>)),
    ).toBeUndefined();
    expect(
      memberRuntimeLabelOf(
        profileOf({
          runtime: { kind: 'a2a', agentCardUrl: 'https://127.0.0.1/a2a' },
        } as Partial<AgentProfile>),
      ),
    ).toBe('远程 Agent 服务');
    const local = memberRuntimeLabelOf(
      profileOf({
        workdir: '/opt/code/project',
        runtime: { kind: 'local-cli', provider: 'codex', command: '/secret/location/cli' },
      } as Partial<AgentProfile>),
    );
    expect(local).toBe('本机 Codex，工作目录 /opt/code/project');
    expect(local).not.toContain('/secret/location');
  });
});
