/**
 * **粘进去的空行不许被吞掉。**
 *
 * 这几个编辑器都按「一行一段、空行留一个空段落」进出（`getText({ blockSeparator: '\n' })`
 * 配 `text.split('\n')`），唯独**粘贴**那一路不是自己的：ProseMirror 缺省用
 * `text.split(/(?:\r\n?|\n)+/)` 解析纯文本，`+` 量词把连续换行折成一次分割。于是
 * 粘一段带空行的正文进去，空行当场消失，而屏幕上与 `onChange` 交出的值同步变化，
 * 看不出哪里丢了东西。
 *
 * `AssetSourceEditor` 那一处最重：它是技能源码 / 专家 JSON 的编辑面，
 * 自己的注释写着「YAML 头、缩进、空行都是正文的一部分」，而被吞掉的段落结构会**落盘**。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { AssetSourceEditor } from '@/features/skill-catalog/ui/AssetSourceEditor.js';
import { MentionTextArea } from '@/shared/ui/MentionTextArea.js';

afterEach(() => {
  cleanup();
});

/** 造一次纯文本 `paste`：jsdom 没有 `DataTransfer`，把 `clipboardData` 直接挂上去。 */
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

function SourceHarness(props: { seen: string[] }) {
  const [text, setText] = useState('');
  return (
    <AssetSourceEditor
      text={text}
      onChange={(next) => {
        props.seen.push(next);
        setText(next);
      }}
    />
  );
}

function PromptHarness(props: { seen: string[] }) {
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

const SKILL_MD = '---\nname: x\n---\n\n# 标题\n\n正文第一段\n\n正文第二段';

describe('粘贴保留空行', () => {
  it('技能源码里的 YAML 头与段落之间的空行一个不少', async () => {
    const seen: string[] = [];
    const view = render(<SourceHarness seen={seen} />);
    const surface = view.container.querySelector('[data-asset-body]');
    expect(surface).not.toBeNull();

    pasteText(surface as Element, SKILL_MD);

    await waitFor(() => {
      expect(seen.at(-1)).toBe(SKILL_MD);
    });
  });

  it('提示词格里的两段式正文，空行还在', async () => {
    const seen: string[] = [];
    const view = render(<PromptHarness seen={seen} />);
    const surface = view.container.querySelector('[data-prompt]');
    expect(surface).not.toBeNull();

    pasteText(surface as Element, '第一段\n\n第二段');

    await waitFor(() => {
      expect(seen.at(-1)).toBe('第一段\n\n第二段');
    });
  });

  /**
   * 复制出去那一端同样要按单个换行接段——tiptap 的剪贴板序列化器缺省用两个换行，
   * 不配的话选中一段带空行的正文复制出去，每个空行都会膨胀。
   */
  it('从提示词格复制出去的纯文本，空行不膨胀', async () => {
    const seen: string[] = [];
    const view = render(<PromptHarness seen={seen} />);
    const surface = view.container.querySelector('[data-prompt]') as Element;

    pasteText(surface, '第一段\n\n第二段');
    await waitFor(() => {
      expect(seen.at(-1)).toBe('第一段\n\n第二段');
    });
    fireEvent.keyDown(surface, { key: 'a', ctrlKey: true });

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
    surface.dispatchEvent(event);

    expect(written.get('text/plain')).toBe('第一段\n\n第二段');
  });
});
