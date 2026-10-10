/**
 * **向团队插件的成员运行时槽贡献 `local-cli`**（G7，硬切 C6-4）。
 *
 * 守的是适配本身：交给本插件任务模型的那一份按对话交付、档位与可达目录原样、成员名与产品名
 * 两格分开；运行时没就绪或运行时名认不出时当场报错，不交一份空结论。
 */
import { describe, expect, it, vi } from 'vitest';

import { externalMemberRuntime, TEAM_MEMBER_RUNTIMES_SLOT } from '@/member-runtime.js';

const TASK = {
  profile: { id: 'p1', displayName: 'Claude Code', provider: 'claude', command: '/opt/bin/claude' },
  text: '把 README 读一遍',
  project: '/repo',
  access: { level: 'read-only' as const, extraDirs: ['/ws'] },
  member: '开发',
  sessionId: 's1',
  workspaceId: 'w1',
  signal: new AbortController().signal,
};

describe('成员运行时（local-cli）', () => {
  it('槽 id 与团队插件约定的一致，承担的是本机命令行这一种', () => {
    expect(TEAM_MEMBER_RUNTIMES_SLOT).toBe('@topos/plugin-team.member-runtimes');
    expect(externalMemberRuntime(() => undefined).kind).toBe('local-cli');
  });

  it('按对话交付派给本插件的任务，所属会话、档位、目录与成员名原样带过去', async () => {
    const runner = vi.fn(async () => ({ status: 'completed', text: '干完了' }));
    const facade = { memberTaskRunner: vi.fn(() => runner) };

    const outcome = await externalMemberRuntime(() => facade as never).run({
      ...TASK,
      correlationKey: 'w-1',
    });

    expect(outcome).toEqual({ status: 'completed', text: '干完了' });
    expect(facade.memberTaskRunner).toHaveBeenCalledWith('s1', 'w1');
    expect(runner).toHaveBeenCalledWith(
      expect.objectContaining({
        delivery: 'conversation',
        text: '把 README 读一遍',
        project: '/repo',
        access: { level: 'read-only', extraDirs: ['/ws'] },
        member: '开发',
        correlationKey: 'w-1',
        profile: expect.objectContaining({
          name: 'Claude Code',
          provider: 'claude',
          enabled: true,
        }),
      }),
    );
  });

  it('运行时没就绪、或运行时名认不出时当场报错', async () => {
    await expect(externalMemberRuntime(() => undefined).run(TASK)).rejects.toThrow('尚未就绪');
    const facade = { memberTaskRunner: vi.fn() };
    await expect(
      externalMemberRuntime(() => facade as never).run({
        ...TASK,
        profile: { ...TASK.profile, provider: 'unknown-cli' },
      }),
    ).rejects.toThrow('unknown-cli');
    expect(facade.memberTaskRunner).not.toHaveBeenCalled();
  });
});
