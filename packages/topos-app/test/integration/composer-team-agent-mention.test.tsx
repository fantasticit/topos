import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';

afterEach(cleanup);

const SUMMON = {
  summoned: { kind: 'team', id: 'slide-team' },
  experts: [],
  teams: [
    {
      kind: 'team',
      id: 'slide-team',
      lead: 'topos-coordinator',
      members: ['topos-coordinator', '开发成员', '评审成员'],
      skills: [],
      source: 'team-md',
      people: {
        'topos-coordinator': { displayName: '主协调 Agent', role: 'leader' },
        开发成员: {
          displayName: '幻灯片开发',
          role: 'member',
          expert: 'slide-developer',
          execution: { kind: 'local-cli', provider: 'claude-code' },
        },
        评审成员: {
          displayName: '质量评审',
          role: 'member',
          expert: 'slide-reviewer',
          execution: { kind: 'local-cli', provider: 'codex' },
        },
      },
    },
  ],
} as never;

function composer(onSend = vi.fn()) {
  return {
    onSend,
    view: render(
      <AppComposer
        summon={SUMMON}
        workspaceId="ws"
        sandboxMode="workspace-write"
        placement="transcript"
        pendingSkill=""
        files={[]}
        workspaces={[]}
        dispatch={() => undefined}
        onSend={onSend}
        onStop={() => undefined}
        onSelectWorkspace={() => undefined}
        onCreateWorkspace={() => undefined}
      />,
    ),
  };
}

describe('任务内继续点名当前小队成员', () => {
  it('输入 @ 后列出执行成员、中文名与已配置的本机运行环境，不把协调者列为执行成员', async () => {
    const { view } = composer();
    const input = view.container.querySelector('[data-composer-input]') as HTMLElement;
    input.focus();
    await userEvent.keyboard('@');

    const developer = view.container.querySelector('[data-agent-id="slide-developer"]');
    expect(developer?.getAttribute('data-agent-display-name')).toBe('幻灯片开发');
    expect(developer?.getAttribute('data-execution-provider')).toBe('claude-code');
    expect(developer?.querySelector('[data-agent-product-icon="claude-code"]')).not.toBeNull();
    expect(view.container.querySelector('[data-agent-id="slide-reviewer"]')).not.toBeNull();
    expect(view.container.querySelector('[data-agent-id="topos-coordinator"]')).toBeNull();
  });

  it('选择成员后插入现有 expert 提及并随本轮消息发送', async () => {
    const { view, onSend } = composer();
    const input = view.container.querySelector('[data-composer-input]') as HTMLElement;
    input.focus();
    await userEvent.keyboard('@');
    await userEvent.click(view.container.querySelector('[data-agent-id="slide-developer"]')!);

    await waitFor(() => {
      expect(
        view.container.querySelector(
          '[data-mention-kind="expert"][data-mention-id="slide-developer"]',
        ),
      ).not.toBeNull();
    });
    await userEvent.click(view.container.querySelector('[data-composer-send="send"]')!);
    expect(String(onSend.mock.calls[0]?.[0]?.text ?? '')).toContain('@expert{slide-developer}');
  });
});
