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

/*
 * **浮层查 `baseElement`，不查 `container`。**
 *
 * 菜单与面板现在经 `DocumentOverlay` portal 到 `document.body`——那是浮层该待的地方
 * （逃出祖先的裁剪与层叠上下文），antd 自己的 Dropdown 一直如此。`view.container`
 * 只是挂载节点，portal 出去的东西不在它里面，于是这些查询一律落空。
 *
 * 改成 `baseElement`（RTL 的文档级作用域）**不是放宽**：元素仍必须存在、仍必须能从这次
 * 渲染的文档里查到；断言「不存在」的那几条作用域反而更大了，更严不更松。
 */
describe('任务内继续点名当前小队成员', () => {
  it.each([
    [0, 'agent', 'codex'],
    [1, 'expert', 'slide-developer'],
    [3, 'file', 'uploads/readme.md'],
  ])('外部执行者、小队成员和文件共存时，键盘索引 %i 选择正确对象', async (steps, kind, id) => {
    const view = render(
      <AppComposer
        summon={SUMMON}
        workspaceId="ws"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={vi.fn()}
        onSend={vi.fn()}
        files={[{ id: 'uploads/readme.md', name: 'readme.md', origin: 'workspace' }]}
        recipients={{
          options: [{ id: 'codex', label: 'Codex' }],
          project: 'D:/project',
          onOpen: vi.fn(),
          onConfigure: vi.fn(),
          onProjectChange: vi.fn(),
        }}
      />,
    );
    await userEvent.click(view.baseElement.querySelector('[data-composer-input]')!);
    await userEvent.keyboard(`@${'{ArrowDown}'.repeat(Number(steps))}{Enter}`);
    await waitFor(() => {
      expect(
        view.baseElement.querySelector(`[data-mention-kind="${kind}"][data-mention-id="${id}"]`),
      ).not.toBeNull();
    });
  });

  it('输入 @ 后列出执行成员、中文名与已配置的本机运行环境，不把协调者列为执行成员', async () => {
    const { view } = composer();
    const input = view.baseElement.querySelector('[data-composer-input]') as HTMLElement;
    input.focus();
    await userEvent.keyboard('@');

    const developer = view.baseElement.querySelector('[data-agent-id="slide-developer"]');
    expect(developer?.getAttribute('data-agent-display-name')).toBe('幻灯片开发');
    expect(developer?.getAttribute('data-execution-provider')).toBe('claude-code');
    expect(developer?.querySelector('[data-agent-product-icon="claude-code"]')).not.toBeNull();
    expect(view.baseElement.querySelector('[data-agent-id="slide-reviewer"]')).not.toBeNull();
    expect(view.baseElement.querySelector('[data-agent-id="topos-coordinator"]')).toBeNull();
  });

  it('选择成员后插入现有 expert 提及并随本轮消息发送', async () => {
    const { view, onSend } = composer();
    const input = view.baseElement.querySelector('[data-composer-input]') as HTMLElement;
    input.focus();
    await userEvent.keyboard('@');
    await userEvent.click(view.baseElement.querySelector('[data-agent-id="slide-developer"]')!);

    await waitFor(() => {
      expect(
        view.baseElement.querySelector(
          '[data-mention-kind="expert"][data-mention-id="slide-developer"]',
        ),
      ).not.toBeNull();
    });
    await userEvent.click(view.baseElement.querySelector('[data-composer-send="send"]')!);
    /*
     * **标识与名字一起写出去。** 只写标识的话，名字在序列化那一步就没了：之后任何一处
     * 想把它画回芯片、或收成人话（归档列表、命令面板、读屏），拿到的都只有
     * `slide-developer` 这种内部标识。
     */
    expect(String(onSend.mock.calls[0]?.[0]?.text ?? '')).toContain(
      '@expert{slide-developer|幻灯片开发}',
    );
  });
});
