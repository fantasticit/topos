/**
 * 输入 / 唤起技能与专家清单：上下键挪高亮，回车选中，不把草稿当普通消息发出去。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';

afterEach(() => {
  cleanup();
});

async function waitForComposerInput(): Promise<HTMLElement> {
  const started = Date.now();
  while (Date.now() - started <= 5_000) {
    const node = document.querySelector('[data-composer-input]') as HTMLElement | null;
    if (node !== null) {
      return node;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  throw new Error('composer input missing');
}

function mountComposer(): ReturnType<typeof userEvent.setup> {
  const user = userEvent.setup();
  render(
    <App
      initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
      assets={[
        { kind: 'skill', id: 'research', workspaceId: 'w1', summary: '调研' },
        { kind: 'skill', id: 'drafting', workspaceId: 'w2' },
        { kind: 'expert', id: 'reviewer', workspaceId: 'w1', summary: '审阅' },
      ]}
    />,
  );
  return user;
}

describe('斜杠选择器', () => {
  it('输入 / 列出技能和专家，默认高亮第一项', async () => {
    const user = mountComposer();
    const input = await waitForComposerInput();
    input.focus();
    await user.keyboard('/');
    expect(document.querySelector('[data-slash-menu] [data-asset-id="research"]')).not.toBeNull();
    expect(document.querySelector('[data-slash-menu] [data-asset-id="reviewer"]')).not.toBeNull();
    expect(
      document
        .querySelector('[data-slash-menu] [data-slash-active="true"]')
        ?.getAttribute('data-asset-id'),
    ).toBe('research');
    expect(document.querySelector('[data-slash-command]')).toBeNull();
    expect(document.querySelector('[data-slash-section="commands"]')).toBeNull();
  });

  it('打前缀只留下匹配项', async () => {
    const user = mountComposer();
    const input = await waitForComposerInput();
    input.focus();
    await user.keyboard('/rev');
    expect(document.querySelector('[data-slash-menu] [data-asset-id="research"]')).toBeNull();
    expect(document.querySelector('[data-slash-menu] [data-asset-id="reviewer"]')).not.toBeNull();
  });

  it('下键挪到专家，回车插入专家节点，不发送', async () => {
    const onSend = vi.fn();
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        assets={[
          { kind: 'skill', id: 'research', workspaceId: 'w1' },
          { kind: 'expert', id: 'reviewer', workspaceId: 'w1' },
        ]}
        onSend={onSend}
      />,
    );
    const input = await waitForComposerInput();
    input.focus();
    await user.keyboard('/');
    await user.keyboard('{ArrowDown}');
    expect(
      document
        .querySelector('[data-slash-menu] [data-slash-active="true"]')
        ?.getAttribute('data-asset-id'),
    ).toBe('reviewer');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(
        document.querySelector('[data-mention-kind="expert"][data-mention-id="reviewer"]'),
      ).not.toBeNull();
    });
    expect(onSend).not.toHaveBeenCalled();
  });
});
