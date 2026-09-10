/**
 * **团队成员那条路改走外部 Agent 插件的 provider。**
 *
 * 从前这里自己拼 argv、自己按行解析两家的 stream-json、自己把跑砸那句话翻成人话——
 * 而 `@topos/plugin-external-agent` 已经把同一件事做完了，且做得更靠谱：任务正文走
 * stdin（不必再防被 `--add-dir` 吃掉）、分片直喂解析器（不累积全文，因此撞不上
 * `ProcessRunner` 那条 8MB 上限、不会被当场 SIGKILL）、终态由 result 帧与退出码分别
 * 判定、进程树连孙进程一起收走。
 *
 * 本文件守的是**这一层适配没有把 108 已有的东西弄丢**：授权档位、够得着哪些目录、
 * 那句边跑边报的进度，以及"没有结论就是失败"。
 */
import { describe, expect, it } from 'vitest';

import type { ProviderAdapter, ProviderTurn } from '@topos/plugin-external-agent';
import type { AgentProfile } from '@topos/plugin-team';

import { externalMemberDelegate } from '@/member-external-delegate.js';

function profileOf(overrides: Partial<AgentProfile> = {}): AgentProfile {
  return {
    id: 'local-claude-code',
    displayName: 'Claude Code',
    description: '开发',
    instructions: '实现任务',
    expert: 'local-claude-code',
    tools: [],
    writable: true,
    runtime: { kind: 'local-cli', provider: 'claude-code', command: '/opt/bin/claude' },
    ...overrides,
  } as AgentProfile;
}

function adapterOf(
  behave: (turn: ProviderTurn) => Promise<void> | void = async () => undefined,
  status: 'completed' | 'failed' | 'cancelled' = 'completed',
  error?: string,
): { adapter: ProviderAdapter; turns: ProviderTurn[] } {
  const turns: ProviderTurn[] = [];
  return {
    turns,
    adapter: {
      run: async (turn) => {
        turns.push(turn);
        await behave(turn);
        return { status, ...(error === undefined ? {} : { error }) };
      },
    },
  };
}

async function runDelegate(
  options: {
    readonly profile?: AgentProfile;
    readonly writable?: boolean;
    readonly behave?: (turn: ProviderTurn) => Promise<void> | void;
    readonly status?: 'completed' | 'failed' | 'cancelled';
    readonly error?: string;
    readonly notes?: string[];
  } = {},
): Promise<{ summary: string | undefined; turn: ProviderTurn | undefined; failed?: unknown }> {
  const { adapter, turns } = adapterOf(
    options.behave ?? ((turn) => void turn.emit({ kind: 'text', text: '干完了' })),
    options.status,
    options.error,
  );
  const delegate = externalMemberDelegate({
    adapter,
    profile: options.profile ?? profileOf(),
    cwd: '/ws',
  });
  try {
    const summary = await delegate({
      task: '把 README 读一遍',
      signal: new AbortController().signal,
      member: {
        name: '开发',
        expert: 'local-claude-code',
        writable: options.writable ?? true,
      },
      workItemId: 'w-1',
      ...(options.notes === undefined
        ? {}
        : { onProgress: (note: string) => options.notes?.push(note) }),
    });
    return { summary, turn: turns[0] };
  } catch (failed) {
    return { summary: undefined, turn: turns[0], failed };
  }
}

describe('成员走外部 provider', () => {
  it('任务正文走 provider，最终文本就是交回的结论', async () => {
    const { summary, turn } = await runDelegate();

    expect(summary).toBe('干完了');
    expect(turn?.prompt).toBe('把 README 读一遍');
    expect(turn?.profile.command).toBe('/opt/bin/claude');
  });

  /*
   * **档位不许在这一层丢掉。** provider 缺省是完全放行（外部 Agent 那条路是用户当场
   * 授权的），而团队成员的边界由用户事先在档案里定死——派活的是团长，一个模型。
   */
  it('只读的成员按只读档交出去', async () => {
    const { turn } = await runDelegate({ writable: false });

    expect(turn?.access?.level).toBe('read-only');
  });

  it('可写的成员按可写档，仍然不是完全放行', async () => {
    const { turn } = await runDelegate({ writable: true });

    expect(turn?.access?.level).toBe('workspace-write');
  });

  it('档案上显式选了完全放行才给完全放行', async () => {
    const { turn } = await runDelegate({
      profile: profileOf({ access: 'unrestricted' } as Partial<AgentProfile>),
    });

    expect(turn?.access?.level).toBe('full');
  });

  /*
   * 换了工作目录时**工作区根要单独加回去**：素材、上传件与交付落点都在那儿，
   * 而它此刻已不在 cwd 之下。
   */
  it('换了工作目录时工作区根仍够得着，档案上另列的也一并交出去', async () => {
    const { turn } = await runDelegate({
      profile: profileOf({
        workdir: '/repo',
        extraDirs: ['/data/inbox'],
      } as Partial<AgentProfile>),
    });

    expect(turn?.cwd).toBe('/repo');
    expect(turn?.access?.extraDirs).toEqual(['/ws', '/data/inbox']);
  });

  it('工作目录就是工作区根时不重复交一遍', async () => {
    const { turn } = await runDelegate({
      profile: profileOf({ workdir: '/ws' } as Partial<AgentProfile>),
    });

    expect(turn?.access?.extraDirs ?? []).toEqual([]);
  });

  /*
   * 进度那一句复用插件自己的工具投影（`createProviderPresentation`）：三家的原始事件
   * 形状各不相同，而那份投影已经把它们收敛成同一套工具事件了。这里只负责把它写成
   * **一句短话**，且**不许带命令原文**——它会被原样摆到团队看板上。
   */
  it('边跑边报一句它在做什么，且不把命令原文摆上屏', async () => {
    const notes: string[] = [];
    await runDelegate({
      notes,
      behave: async (turn) => {
        await turn.emit({
          kind: 'observation',
          data: {
            type: 'tool_use',
            id: 'tu-1',
            name: 'Bash',
            input: { command: 'echo 秘密令牌', description: '读 README' },
          },
        });
        await turn.emit({ kind: 'text', text: '干完了' });
      },
    });

    expect(notes).toEqual(['读 README']);
    expect(notes.join('')).not.toContain('秘密令牌');
  });

  it('没有描述时只报工具名，宁可少说', async () => {
    const notes: string[] = [];
    await runDelegate({
      notes,
      behave: async (turn) => {
        await turn.emit({
          kind: 'observation',
          data: { type: 'tool_use', id: 'tu-2', name: 'Read', input: { file_path: '/etc/hosts' } },
        });
        await turn.emit({ kind: 'text', text: '干完了' });
      },
    });

    expect(notes).toEqual(['正在执行 Read']);
    expect(notes.join('')).not.toContain('/etc/hosts');
  });

  it('provider 报失败时把它自己说的话带出来', async () => {
    const { failed } = await runDelegate({
      status: 'failed',
      error: 'Credit balance is too low',
      behave: () => undefined,
    });

    expect(String(failed)).toContain('Credit balance is too low');
    expect(String(failed)).toContain('Claude Code');
  });

  it('跑完了却一个字都没交回，算失败而不是交一份空结论', async () => {
    const { failed } = await runDelegate({ behave: () => undefined });

    expect(String(failed)).toContain('Claude Code');
  });
});

/**
 * **三家的额外可达目录都真的传得下去。**
 *
 * 这里曾经有过一条降级：Codex 走 app-server 的 `thread/start`，而"cwd 之外还够得着
 * 哪些"在那份 RPC 上怎么表达，当时没有一手证据，于是配了额外目录的 Codex 成员会收到
 * 一句明确的失败——那比静默丢掉好，但仍然是派不动。
 *
 * 后来在本机跑 `codex app-server generate-json-schema` 拿到了协议 schema：
 * `ThreadStartParams.config` 是任意对象（等价于 `-c` 的配置覆盖），而
 * `SandboxWorkspaceWrite.writable_roots` 收的正是一份目录清单。降级因此撤掉了，
 * 落点在 provider 那一层（`providers/codex.ts` 的 `codexWritableRoots`）。
 */
describe('三家都传得下额外可达目录', () => {
  it('Codex 也照常派得出去，目录交给 provider 去落', async () => {
    const { summary, turn } = await runDelegate({
      profile: profileOf({
        displayName: 'Codex',
        runtime: { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' },
        extraDirs: ['/data/inbox'],
      } as Partial<AgentProfile>),
    });

    expect(summary).toBe('干完了');
    expect(turn?.access?.extraDirs).toEqual(['/data/inbox']);
  });

  it('Gemini 是第三家，同一条路一个字不改', async () => {
    const { summary, turn } = await runDelegate({
      profile: profileOf({
        displayName: 'Gemini CLI',
        runtime: { kind: 'local-cli', provider: 'gemini', command: '/opt/bin/gemini' },
      } as Partial<AgentProfile>),
      writable: false,
    });

    expect(summary).toBe('干完了');
    expect(turn?.profile.provider).toBe('gemini');
    expect(turn?.access?.level).toBe('read-only');
  });
});
