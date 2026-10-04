/**
 * **Markdown 资产源码面：粘进来与复制出去，空行都得原样。**
 *
 * 这一处是三个编辑器里唯一会**落盘**的：它自己的注释写着「YAML 头、缩进、空行都是正文
 * 的一部分」，而 ProseMirror 缺省的纯文本粘贴用 `/(?:\r\n?|\n)+/` 把连续换行折成一次
 * 分割——把一份 Markdown 粘进来再保存，段落结构就这么被改写了。
 *
 * 复制出去那一端同样要守：tiptap 的剪贴板序列化器缺省用两个换行接段落，不配的话选中
 * 一份 Markdown 复制到终端或别的编辑器，每个空行都会翻倍。同应用内粘回走的是 HTML
 * 那一路，所以这条**只有出到外面才现形**——也正因为如此，它必须有用例，不能靠肉眼。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { AssetSourceEditor } from '@/features/launchpad/ui/AssetSourceEditor.js';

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

/** 造一次 `copy`，把 ProseMirror 写进剪贴板的纯文本捞出来。 */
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

function Harness(props: { seen: string[]; initial?: string }) {
  const [text, setText] = useState(props.initial ?? '');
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

const SKILL_MD = '---\nname: x\n---\n\n# 标题\n\n正文第一段\n\n正文第二段';

function surfaceOf(container: HTMLElement): Element {
  const surface = container.querySelector('[data-asset-body]');
  expect(surface).not.toBeNull();
  return surface as Element;
}

describe('Markdown 资产源码面的剪贴板', () => {
  it('粘一份带 YAML 头的文档：头与段落之间的空行一个不少', async () => {
    const seen: string[] = [];
    const view = render(<Harness seen={seen} />);

    pasteText(surfaceOf(view.container), SKILL_MD);

    await waitFor(() => {
      expect(seen.at(-1)).toBe(SKILL_MD);
    });
  });

  it('连着几个空行就是几个，开头结尾的也不裁掉', async () => {
    const seen: string[] = [];
    const source = '\n\nA\n\n\nB\n\n';
    const view = render(<Harness seen={seen} />);

    pasteText(surfaceOf(view.container), source);

    await waitFor(() => {
      expect(seen.at(-1)).toBe(source);
    });
  });

  it('复制出去的纯文本，空行不翻倍', async () => {
    const seen: string[] = [];
    const view = render(<Harness seen={seen} />);
    const surface = surfaceOf(view.container);

    pasteText(surface, SKILL_MD);
    await waitFor(() => {
      expect(seen.at(-1)).toBe(SKILL_MD);
    });
    fireEvent.keyDown(surface, { key: 'a', ctrlKey: true });

    expect(copyText(surface)).toBe(SKILL_MD);
  });
});
