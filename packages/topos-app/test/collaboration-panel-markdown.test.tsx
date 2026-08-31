/**
 * Agent 的回复与主对话助手正文是同一种内容：模型生成的 Markdown。
 * 这里测接线而不测 Streamdown 自身，避免 jsdom 下异步高亮插件干扰判据。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ComponentProps } from 'react';
import type { CollaborationPort } from '@topos/plugin-subagent/ui';
import { uiMarkdown } from '@/ui-markdown.js';

const rendered: string[] = [];

vi.mock('streamdown', () => ({
  Streamdown: (props: Record<string, unknown>) => {
    rendered.push(String(props.children ?? ''));
    return <div data-fake-streamdown="true">{props.children as never}</div>;
  },
}));

const { CollaborationPanel: OwnerPanel, PluginServicesProvider } =
  await import('@topos/plugin-subagent/ui');
function CollaborationPanel(props: ComponentProps<typeof OwnerPanel>) {
  return (
    <PluginServicesProvider services={{ markdown: uiMarkdown }}>
      <OwnerPanel {...props} />
    </PluginServicesProvider>
  );
}

beforeEach(() => rendered.splice(0));
afterEach(cleanup);

function port(): CollaborationPort {
  const participant = {
    kind: 'member' as const,
    id: 'researcher',
    sessionId: 'parent--member-researcher',
    displayName: '谭溯源',
  };
  return {
    participants: [{ participant, status: 'active' }],
    messages: [
      {
        id: 'outgoing',
        from: { kind: 'user', id: 'user' },
        to: [participant],
        body: '请给出 **核心结论**',
        createdAt: 1,
        status: 'replied',
        intent: 'explain',
      },
      {
        id: 'incoming',
        from: participant,
        to: [{ kind: 'user', id: 'user', sessionId: 'parent' }],
        body: '## 核心结论\n\n1. 第一条\n2. 第二条',
        createdAt: 2,
        status: 'delivered',
        intent: 'coordinate',
      },
    ],
    loading: false,
    send: vi.fn(),
    refresh: vi.fn(),
    setVisible: vi.fn(),
  };
}

describe('运行干预回复的 Markdown', () => {
  it('只把 Agent 回复原样交给主对话 Markdown 渲染器', () => {
    const view = render(<CollaborationPanel port={port()} today={0} onClose={vi.fn()} />);

    expect(rendered.length).toBeGreaterThan(0);
    expect(new Set(rendered)).toEqual(new Set(['## 核心结论\n\n1. 第一条\n2. 第二条']));
    expect(view.container.querySelector('[data-collaboration-markdown="true"]')).not.toBeNull();
    expect(view.container.textContent).toContain('请给出 **核心结论**');
  });
});
