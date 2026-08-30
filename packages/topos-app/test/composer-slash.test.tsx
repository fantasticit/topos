/**
 * 输入 / 唤起技能与专家清单：上下键挪高亮，回车选中，不把草稿当普通消息发出去。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import { registerCommands, disposeCommands } from '@/../test/fixtures/composer-commands.js';
import { SlashPicker } from '@/SlashPicker.js';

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

function mountComposer(): ReturnType<typeof userEvent.setup> {
  const user = userEvent.setup();
  registerCommands([
    { id: 'research', kind: 'skill', summary: '调研' },
    { id: 'reviewer', kind: 'expert', summary: '审阅' },
  ]);
  render(<App initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }} />);
  return user;
}

describe('斜杠选择器', () => {
  it('输入 / 列出技能和专家，默认高亮第一项', async () => {
    const user = mountComposer();
    const input = await waitForComposerInput();
    input.focus();
    await user.keyboard('/');
    await waitFor(() =>
      expect(
        document.querySelector('[data-slash-menu] [data-command-id="research"]'),
      ).not.toBeNull(),
    );
    expect(document.querySelector('[data-slash-menu] [data-command-id="reviewer"]')).not.toBeNull();
    expect(
      document
        .querySelector('[data-slash-menu] [data-slash-active="true"]')
        ?.getAttribute('data-command-id'),
    ).toBe('research');
    expect(document.querySelector('[data-slash-command]')).toBeNull();
    expect(document.querySelector('[data-slash-section="commands"]')).toBeNull();
  });

  it('打前缀只留下匹配项', async () => {
    const user = mountComposer();
    const input = await waitForComposerInput();
    input.focus();
    await user.keyboard('/rev');
    expect(document.querySelector('[data-slash-menu] [data-command-id="research"]')).toBeNull();
    expect(document.querySelector('[data-slash-menu] [data-command-id="reviewer"]')).not.toBeNull();
  });

  it('下键挪到专家，回车插入专家节点，不发送', async () => {
    const onSend = vi.fn();
    const user = userEvent.setup();
    registerCommands([
      { id: 'research', kind: 'skill' },
      { id: 'reviewer', kind: 'expert' },
    ]);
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
      expect(
        document.querySelector('[data-slash-menu] [data-command-id="reviewer"]'),
      ).not.toBeNull(),
    );
    await user.keyboard('{ArrowDown}');
    expect(
      document
        .querySelector('[data-slash-menu] [data-slash-active="true"]')
        ?.getAttribute('data-command-id'),
    ).toBe('reviewer');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => {
      expect(
        document.querySelector('[data-mention-kind="expert"][data-mention-id="reviewer"]'),
      ).not.toBeNull();
    });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('高亮掉出清单视口时改清单 scrollTop', () => {
    const items = Array.from({ length: 12 }, (_, index) => ({
      kind: 'extension' as const,
      id: `s${String(index)}`,
      title: `s${String(index)}`,
      summary: '',
    }));
    const orig = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
      const el = this as HTMLElement;
      if (el.getAttribute('data-slash-menu') === 'true') {
        return rect(0, 80);
      }
      if (el.getAttribute('data-slash-active') === 'true') {
        return rect(200, 40);
      }
      return orig.call(this);
    };
    try {
      render(
        <SlashPicker
          items={items}
          active={11}
          onHover={() => undefined}
          onPick={() => undefined}
        />,
      );
      expect((document.querySelector('[data-slash-menu]') as HTMLElement).scrollTop).toBe(160);
    } finally {
      Element.prototype.getBoundingClientRect = orig;
    }
  });
});

function rect(top: number, height: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    left: 0,
    right: 200,
    bottom: top + height,
    width: 200,
    height,
    toJSON() {
      return this;
    },
  };
}
