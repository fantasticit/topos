/**
 * **提示词格：粘进来与复制出去，空行都得原样。**
 *
 * 插件提示词与协作输入框走的都是这一个组件。它按「一行一段、空行留一个空段落」
 * 进出，而 ProseMirror 缺省的纯文本粘贴会把连续换行折成一次分割——段落之间那个空行
 * 当场消失，屏幕上与回调值同步变化，看不出哪里丢了东西。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { MentionTextArea } from '@/shared/ui/MentionTextArea.js';

afterEach(() => {
  cleanup();
});

function pasteText(target: Element, text: string): void {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files: [],
      getData: (kind: string) => (kind === 'text/plain' ? text : ''),
      types: ['text/plain'],
    },
  });
  target.dispatchEvent(event);
}

function copyText(target: Element): string | undefined {
  const written = new Map<string, string>();
  const event = new Event('copy', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      clearData: () => written.clear(),
      setData: (kind: string, value: string) => written.set(kind, value),
      getData: (kind: string) => written.get(kind) ?? '',
      files: [],
      types: [],
    },
  });
  target.dispatchEvent(event);
  return written.get('text/plain');
}

function Harness(props: { seen: string[] }) {
  const [text, setText] = useState('');
  return (
    <MentionTextArea
      hook="data-prompt"
      label="提示词"
      text={text}
      onChange={(next) => {
        props.seen.push(next);
        setText(next);
      }}
    />
  );
}

const surfaceOf = (container: HTMLElement): Element => {
  const surface = container.querySelector('[data-prompt]');
  expect(surface).not.toBeNull();
  return surface as Element;
};

describe('提示词格的剪贴板', () => {
  it('两段式正文粘进来，空行还在', async () => {
    const seen: string[] = [];
    const view = render(<Harness seen={seen} />);

    pasteText(surfaceOf(view.container), '第一段\n\n第二段');

    await waitFor(() => {
      expect(seen.at(-1)).toBe('第一段\n\n第二段');
    });
  });

  /** 引用与空行混在一起：芯片要还原，空行也要留着，两件事不能顾此失彼。 */
  it('引用与空行混排时，芯片还原且空行留着', async () => {
    const seen: string[] = [];
    const source = '@expert{researcher}\n\n看一下这个\n\n结束';
    const view = render(<Harness seen={seen} />);

    pasteText(surfaceOf(view.container), source);

    await waitFor(() => {
      expect(seen.at(-1)).toBe(source);
    });
    expect(view.container.querySelector('[data-mention-kind="expert"]')).not.toBeNull();
  });

  it('复制出去的纯文本，空行不膨胀', async () => {
    const seen: string[] = [];
    const view = render(<Harness seen={seen} />);
    const surface = surfaceOf(view.container);

    pasteText(surface, '第一段\n\n第二段');
    await waitFor(() => {
      expect(seen.at(-1)).toBe('第一段\n\n第二段');
    });
    fireEvent.keyDown(surface, { key: 'a', ctrlKey: true });

    expect(copyText(surface)).toBe('第一段\n\n第二段');
  });
});
