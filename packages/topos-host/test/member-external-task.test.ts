/**
 * **团队成员那条路与外部 Agent 走同一套任务机制。**
 *
 * 用户实测里的原话：「单独 @ 外部 agent 可以看到明确的消息和使用轨迹，但是 team 里看不到，
 * 调度方式要和 external-agent 实现一致，**不要写两套逻辑**。」
 *
 * 上一步只统一了执行层（成员不再自建 argv 与流式读者，改调 provider）。这一步统一任务层：
 * 成员的那一次执行走 `ExternalManager.dispatch`，于是 turns、usage、logs、git diff、
 * 执行卡与详情弹窗**一份都不用重写**——它们本来就是围绕 `ExternalTask` 长的。
 *
 * 裁决见 `openspec/changes/topos-team-external-convergence/design.md`。
 */
import { describe, expect, it } from 'vitest';

import type { AgentProfile } from '@topos/plugin-team';

import { externalMemberDelegate, type MemberTaskRunner } from '@/member-external-delegate.js';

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

function runnerOf(outcome: { text?: string; status?: string; error?: string } = {}): {
  runner: MemberTaskRunner;
  calls: Parameters<MemberTaskRunner>[0][];
} {
  const calls: Parameters<MemberTaskRunner>[0][] = [];
  return {
    calls,
    runner: async (request) => {
      calls.push(request);
      return {
        status: outcome.status ?? 'completed',
        text: outcome.text ?? '干完了',
        ...(outcome.error === undefined ? {} : { error: outcome.error }),
      };
    },
  };
}

async function run(
  options: {
    profile?: AgentProfile;
    writable?: boolean;
    outcome?: Parameters<typeof runnerOf>[0];
  } = {},
) {
  const { runner, calls } = runnerOf(options.outcome);
  const delegate = externalMemberDelegate({
    runTask: runner,
    profile: options.profile ?? profileOf(),
    cwd: '/ws',
  });
  try {
    const summary = await delegate({
      task: '把 README 读一遍',
      signal: new AbortController().signal,
      member: { name: '开发', expert: 'local-claude-code', writable: options.writable ?? true },
      workItemId: 'w-1',
    });
    return { summary, request: calls[0], failed: undefined };
  } catch (failed) {
    return { summary: undefined, request: calls[0], failed };
  }
}

describe('成员执行走外部任务', () => {
  it('交出去的是一次任务派发，不是一次裸的 provider 调用', async () => {
    const { summary, request } = await run();

    expect(summary).toBe('干完了');
    expect(request?.text).toBe('把 README 读一遍');
    expect(request?.profile.command).toBe('/opt/bin/claude');
    expect(request?.profile.provider).toBe('claude');
  });

  /*
   * **`delivery: 'conversation'` 是这条路要的那一格**：它让成员的消息、用量与执行卡
   * 直接落进团长的对话流——那正是用户说的"team 里也要能看到"。少了它，成员跑完之后
   * 团队看板上仍然只有一行任务标题。
   */
  it('按对话交付派活，成员的消息与用量因此进得了团长的转录', async () => {
    const { request } = await run();

    expect(request?.delivery).toBe('conversation');
  });

  /** 档位一路带到任务上——派活的是团长（一个模型），只读的成员必须真的只读。 */
  it('只读成员按只读档派活', async () => {
    const { request } = await run({ writable: false });

    expect(request?.access?.level).toBe('read-only');
  });

  it('换了工作目录时工作区根仍够得着', async () => {
    const { request } = await run({
      profile: profileOf({ workdir: '/repo', extraDirs: ['/data'] } as Partial<AgentProfile>),
    });

    expect(request?.project).toBe('/repo');
    expect(request?.access?.extraDirs).toEqual(['/ws', '/data']);
  });

  it('任务没跑成时把它自己说的话带出来', async () => {
    const { failed } = await run({
      outcome: { status: 'failed', error: 'Credit balance is too low', text: '' },
    });

    expect(String(failed)).toContain('Credit balance is too low');
    expect(String(failed)).toContain('Claude Code');
  });

  it('原文过长时留的是**尾巴**——命令行把失败原因写在最后一行', async () => {
    // 前面是横幅与版本号，真正有用的那句在末尾：砍头留尾才留得住它。
    const banner = 'Claude Code CLI v1.2.3 starting up. '.repeat(40);
    const { failed } = await run({
      outcome: { status: 'failed', error: `${banner}Invalid API key · 请先登录`, text: '' },
    });

    expect(String(failed)).toContain('Invalid API key');
    // 截了要看得出来：留了个记号，而不是让人以为原文就是这么开头的。
    expect(String(failed)).toContain('…');
  });

  it('跑完了却一个字都没交回，算失败而不是交一份空结论', async () => {
    const { failed } = await run({ outcome: { text: '' } });

    expect(String(failed)).toContain('Claude Code');
  });
});

/**
 * **产品名与成员名是两个问题，两个都要交出去。**
 *
 * `profile.name` 答"跑在谁身上"（`Claude Code`），`member` 答"团里的哪个位置领的这件活"
 * （`开发` / `复核`）。只交前者的后果实测过：团长会话里 9195 条成员执行帧，每一条只说得出
 * `agent: "Claude Code"`——同一个产品上并行跑着的两位成员，在屏幕上是同一个人。
 */
describe('派出去的那次任务说得出是谁领的活', () => {
  it('成员名随任务一起交给执行方', async () => {
    const { request } = await run();

    expect(request?.member).toBe('开发');
  });

  it('成员名与产品名分开两格，不互相顶替', async () => {
    const { request } = await run();

    expect(request?.profile.name).toBe('Claude Code');
    expect(request?.member).not.toBe(request?.profile.name);
  });
});
