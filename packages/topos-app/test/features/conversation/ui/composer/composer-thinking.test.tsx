import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ThinkingConfig } from '@topos/core/thinking';
import { ComposerThinking } from '@/features/conversation/ui/composer/ComposerThinking.js';

afterEach(cleanup);

const LEVELS: ThinkingConfig = {
  kind: 'levels',
  mapping: 'reasoning_effort',
  defaultValue: 'low',
  options: [
    { value: 'low', label: '低', enabled: true },
    { value: 'high', label: '高', enabled: true },
  ],
};

function Harness(props: {
  config?: ThinkingConfig;
  choices?: { value: string | undefined; label: string }[];
}) {
  const [value, setValue] = useState<string>();
  return (
    <ComposerThinking
      {...(props.config === undefined ? {} : { config: props.config })}
      {...(props.choices === undefined ? {} : { choices: props.choices })}
      value={value}
      onChange={setValue}
      onConfigure={vi.fn()}
    />
  );
}

function pickOf(container: HTMLElement) {
  return container.querySelector<HTMLElement>('[data-thinking-pick]');
}

it('「默认」时只显示图标；选了档位后在工具条上显示档名', async () => {
  const view = render(<Harness config={LEVELS} />);
  const pick = pickOf(view.container)!;
  expect(pick.textContent).toBe('');
  fireEvent.click(pick);
  fireEvent.click(
    await waitFor(() => document.querySelector<HTMLElement>('[data-thinking-option="high"]')!),
  );
  await waitFor(() =>
    expect(pickOf(view.container)!.getAttribute('data-thinking-value')).toBe('high'),
  );
  expect(pickOf(view.container)!.textContent).toBe('高');
});

it('不支持思考（固定或未配置）时不摆', () => {
  const view = render(<Harness config={{ kind: 'fixed' }} />);
  expect(pickOf(view.container)).toBeNull();
  cleanup();
  const none = render(<Harness />);
  expect(pickOf(none.container)).toBeNull();
});

it('键盘：↓ 移到下一档，Esc 关闭并把焦点还给控件', async () => {
  const view = render(<Harness config={LEVELS} />);
  const pick = pickOf(view.container)!;
  fireEvent.click(pick);
  const menu = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-thinking-menu]');
    expect(found).not.toBeNull();
    return found!;
  });
  const rows = menu.querySelectorAll<HTMLElement>('[data-thinking-option]');
  rows[0]!.focus();
  fireEvent.keyDown(menu, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(rows[1]);
  fireEvent.keyDown(menu, { key: 'Escape' });
  await waitFor(() => expect(document.querySelector('[data-thinking-menu]')).toBeNull());
  expect(document.activeElement).toBe(pickOf(view.container));
});

it('直接给档位（程序上报的档名）时走同一控件', async () => {
  const view = render(
    <Harness
      choices={[
        { value: undefined, label: '默认' },
        { value: 'xhigh', label: '极高' },
      ]}
    />,
  );
  fireEvent.click(pickOf(view.container)!);
  fireEvent.click(
    await waitFor(() => document.querySelector<HTMLElement>('[data-thinking-option="xhigh"]')!),
  );
  await waitFor(() => expect(pickOf(view.container)!.textContent).toBe('极高'));
});
