import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ComponentProps } from 'react';
import {
  CollaborationLauncher,
  CollaborationPanel as OwnerPanel,
  PluginServicesProvider,
  type CollaborationPort,
} from '@topos/plugin-subagent/ui';
import { uiMessageEditor } from '@/ui-message-editor.js';
import { uiMarkdown } from '@/ui-markdown.js';

const services = { messageEditor: uiMessageEditor, markdown: uiMarkdown };
function CollaborationPanel(props: ComponentProps<typeof OwnerPanel>) {
  return (
    <PluginServicesProvider services={services}>
      <OwnerPanel {...props} />
    </PluginServicesProvider>
  );
}

afterEach(() => cleanup());

function collaborationPort(): CollaborationPort {
  return {
    participants: [
      {
        participant: {
          kind: 'member',
          id: 'topic-researcher',
          sessionId: 'parent--member-topic-researcher.p1',
          expert: 'researcher',
          displayName: '谭溯源',
        },
        status: 'active',
      },
    ],
    messages: [],
    loading: false,
    send: vi.fn(),
    refresh: vi.fn(),
    setVisible: vi.fn(),
  };
}

function endedSubagentPort(): CollaborationPort {
  return {
    participants: [
      {
        participant: {
          kind: 'subagent',
          id: 'e6758059-281f-4f77-9502-e2666ce6f148',
          sessionId: 'session--sub-e6758059-281f-4f77-9502-e2666ce6f148',
          expert: 'topic-researcher',
        },
        status: 'ended',
      },
    ],
    messages: [
      {
        id: 'message-1',
        from: { kind: 'user', id: 'user' },
        to: [
          {
            kind: 'subagent',
            id: 'e6758059-281f-4f77-9502-e2666ce6f148',
            sessionId: 'session--sub-e6758059-281f-4f77-9502-e2666ce6f148',
          },
        ],
        body: '什么进展',
        createdAt: 100,
        status: 'delivered',
      },
      {
        id: 'unrelated-message',
        from: {
          kind: 'subagent',
          id: 'e6758059-281f-4f77-9502-e2666ce6f148',
          sessionId: 'session--sub-e6758059-281f-4f77-9502-e2666ce6f148',
        },
        to: [{ kind: 'root', id: 'root', sessionId: 'session' }],
        body: '另一条无关协作消息',
        createdAt: 101,
        status: 'delivered',
      },
    ],
    loading: false,
    send: vi.fn(),
    refresh: vi.fn(),
    setVisible: vi.fn(),
  };
}

describe('Agent 对话参与者', () => {
  it('发送前选择干预类型，并将结构化意图交给运行时', async () => {
    const user = userEvent.setup();
    const port = collaborationPort();
    render(<CollaborationPanel port={port} today={0} onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: '补充资料' }));
    await user.type(screen.getByRole('textbox', { name: '输入干预指令' }), '只使用官方来源');
    await user.click(screen.getByRole('button', { name: '发送干预' }));

    expect(port.send).toHaveBeenCalledWith(
      'parent--member-topic-researcher.p1',
      'context',
      '只使用官方来源',
    );
  });

  it('发送尚未完成时忽略重复提交', async () => {
    const user = userEvent.setup();
    const port = collaborationPort();
    let finish = (): void => undefined;
    vi.mocked(port.send).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(<CollaborationPanel port={port} today={0} onClose={vi.fn()} />);
    await user.type(screen.getByRole('textbox', { name: '输入干预指令' }), '缩小范围');

    const send = screen.getByRole('button', { name: '发送干预' });
    await user.dblClick(send);
    expect(port.send).toHaveBeenCalledTimes(1);
    finish();
  });

  it('打开面板后直接聚焦消息编辑器', async () => {
    render(<CollaborationPanel port={collaborationPort()} today={0} onClose={vi.fn()} />);
    const composer = screen.getByRole('textbox', { name: '输入干预指令' });

    await waitFor(() => expect(document.activeElement).toBe(composer));
    expect(screen.getByRole('button', { name: '关闭运行干预' })).not.toBe(document.activeElement);
  });

  it('团队成员优先展示专家名称', () => {
    const { container } = render(
      <CollaborationPanel port={collaborationPort()} today={0} onClose={vi.fn()} />,
    );

    expect(screen.getByRole('button', { name: '谭溯源，可联系' })).toBeTruthy();
    expect(screen.getAllByText('谭溯源')).toHaveLength(1);
    expect(screen.getByRole('button', { name: '发送干预' })).toBeTruthy();
    expect(container.querySelector('[data-composer-input="true"]')).toBeTruthy();
    expect(container.querySelector('.ant-input')).toBeNull();
    expect(screen.queryByText('parent--member-topic-researcher.p1')).toBeNull();
  });

  it('将参与者类型与状态收入提示，标签只保留名称', async () => {
    const user = userEvent.setup();
    render(<CollaborationPanel port={collaborationPort()} today={0} onClose={vi.fn()} />);

    const participant = screen.getByRole('button', { name: '谭溯源，可联系' });
    expect(participant.textContent).toBe('谭溯源');

    await user.hover(participant);
    expect((await screen.findByRole('tooltip')).textContent).toBe('团队成员 · 可联系');
  });

  it('输入 @ 后列出可联系的 Agent，选择后带入输入框', async () => {
    const user = userEvent.setup();
    render(<CollaborationPanel port={collaborationPort()} today={0} onClose={vi.fn()} />);

    const composer = screen.getByRole('textbox', { name: '输入干预指令' });
    await user.type(composer, '@');

    expect(document.activeElement).toBe(composer);
    expect(screen.getByRole('listbox', { name: '可联系的 Agent' })).toBeTruthy();
    await user.click(screen.getByRole('option', { name: '选择谭溯源' }));
    expect(composer.textContent).toBe('@谭溯源 ');
  });

  it('协作状态刷新时保留输入焦点与草稿', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <CollaborationPanel port={collaborationPort()} today={0} onClose={vi.fn()} />,
    );
    const composer = screen.getByRole('textbox', { name: '输入干预指令' });
    await user.click(composer);
    await user.type(composer, '继续跟进');

    rerender(<CollaborationPanel port={collaborationPort()} today={0} onClose={vi.fn()} />);

    expect(document.activeElement).toBe(composer);
    expect(composer.textContent).toBe('继续跟进');
  });

  it('子 Agent 显示专家名，并明确提示已结束且没有回复', () => {
    render(<CollaborationPanel port={endedSubagentPort()} today={0} onClose={vi.fn()} />);

    expect(screen.getAllByText('topic-researcher')).toHaveLength(1);
    expect(screen.queryByText('e6758059-281f-4f77-9502-e2666ce6f148')).toBeNull();
    expect(screen.getByText(/对方已结束，未回复/u)).toBeTruthy();
  });
});

describe('Agent 对话入口', () => {
  it('没有可联系的 Agent 时不渲染入口', () => {
    render(<CollaborationLauncher count={0} launcherRef={{ current: null }} onOpen={vi.fn()} />);

    expect(screen.queryByRole('button', { name: /打开运行干预/u })).toBeNull();
  });

  it('紧凑状态仍保留数量和完整的可访问名称', () => {
    render(<CollaborationLauncher count={2} launcherRef={{ current: null }} onOpen={vi.fn()} />);

    const launcher = screen.getByRole('button', { name: '打开运行干预：2 位可干预' });
    expect(launcher.getAttribute('aria-label')).toBe('打开运行干预：2 位可干预');
    expect(launcher.textContent).toBe('运行干预2');
  });
});
