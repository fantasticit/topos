/**
 * composer 点技能/专家/文件：正文节点，提交 token，不要外置 chip。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerCommands, disposeCommands } from '@/../test/fixtures/composer-commands.js';
import { App } from '@/App.js';
import { AppComposer } from '@/AppComposer.js';
import { initialState } from '@/app-state.js';

afterEach(() => {
  cleanup();
  disposeCommands();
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

describe('composer mention 节点', () => {
  it('点技能插入节点，提交正文含 @skill{id}', async () => {
    registerCommands([{ id: 'research', kind: 'skill' }]);
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        onSend={onSend}
      />,
    );
    const input = await waitForComposerInput();
    input.focus();
    await user.keyboard('/');
    await waitFor(() =>
      expect(document.querySelector('[data-command-id="research"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-command-id="research"]')!);
    await waitFor(() => {
      expect(
        document.querySelector('[data-mention-kind="skill"][data-mention-id="research"]'),
      ).not.toBeNull();
    });
    expect(document.querySelector('[data-skill-chip]')).toBeNull();
    await user.click(document.querySelector('[data-composer-send="send"]')!);
    expect(String(onSend.mock.calls[0]?.[0]?.text ?? '')).toContain('@skill{research}');
  });

  it('点专家插入节点，提交含 @expert{id}', async () => {
    registerCommands([{ id: 'reviewer', kind: 'expert' }]);
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        onSend={onSend}
      />,
    );
    /*
     * **走斜杠那条路**：`+` 号里的专家档已撤（用户裁决，见
     * `composer-team-removed.test.tsx`）。这条用例守的不是那个入口，是
     * **`@expert{id}` 这个 mention 进不进得了消息**——那条语法一个字没变，
     * 现在从 `/` 里挑；`@` 菜单只提供文件。
     */
    const input = await waitForComposerInput();
    input.focus();
    await user.keyboard('/');
    await waitFor(() =>
      expect(document.querySelector('[data-command-id="reviewer"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-command-id="reviewer"]')!);
    await waitFor(() => {
      expect(
        document.querySelector('[data-mention-kind="expert"][data-mention-id="reviewer"]'),
      ).not.toBeNull();
    });
    expect(document.querySelector('[data-expert-chip]')).toBeNull();
    await user.click(document.querySelector('[data-composer-send="send"]')!);
    expect(String(onSend.mock.calls[0]?.[0]?.text ?? '')).toContain('@expert{reviewer}');
  });

  it('@ 菜单只列当前会话文件', async () => {
    const user = userEvent.setup();
    render(
      <AppComposer
        sandboxMode="workspace-write"
        dispatch={() => undefined}
        workspaceId="w1"
        sessionId="s1"
        placement="launchpad"
        uiServices={() => ({
          control: {
            call: async () => [
              {
                id: 'a1',
                name: 'here.bin',
                kind: 'document',
                status: 'available',
                bytes: 12,
                createdAt: 1,
                mediaType: 'text/plain',
                sessionId: 's1',
              },
              {
                id: 'a2',
                name: 'other.bin',
                kind: 'document',
                status: 'available',
                bytes: 8,
                createdAt: 1,
                mediaType: 'text/plain',
                sessionId: 's2',
              },
            ],
          },
        })}
      />,
    );
    const input = await waitForComposerInput();
    input.focus();
    await user.keyboard('@');
    await waitFor(() =>
      expect(document.querySelector('[data-at-menu] [data-file-id="a1"]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-at-menu] [data-file-id="a2"]')).toBeNull();
    expect(
      [...document.querySelectorAll('[data-at-menu] [data-mention-source]')].map((item) =>
        item.getAttribute('data-mention-source'),
      ),
    ).toEqual(['file']);
  });

  it('点 @ 文件插入节点，提交含 @file{id|label}', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(
      <AppComposer
        sandboxMode="workspace-write"
        dispatch={() => undefined}
        workspaceId="w1"
        sessionId="s1"
        placement="launchpad"
        uiServices={() => ({
          control: {
            call: async () => [
              {
                id: 'a1',
                name: 'notes.bin',
                kind: 'document',
                status: 'available',
                bytes: 12,
                createdAt: 1,
                mediaType: 'text/plain',
                sessionId: 's1',
              },
            ],
          },
        })}
        onSend={onSend}
      />,
    );
    const input = await waitForComposerInput();
    input.focus();
    await user.keyboard('@');
    await waitFor(() => expect(document.querySelector('[data-file-id="a1"]')).not.toBeNull());
    await user.click(document.querySelector('[data-file-id="a1"]')!);
    await waitFor(() => {
      expect(
        document.querySelector('[data-mention-kind="file"][data-mention-id="a1"]'),
      ).not.toBeNull();
    });
    await user.click(document.querySelector('[data-composer-send="send"]')!);
    expect(String(onSend.mock.calls[0]?.[0]?.text ?? '')).toContain('@file{a1|notes.bin}');
  });
});
