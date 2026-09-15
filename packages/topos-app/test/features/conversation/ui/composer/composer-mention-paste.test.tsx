/**
 * **粘回输入框要还原成芯片。**
 *
 * 复制那一侧交出的是输入框文法（`user-message-copy.test.tsx`）；这一侧证明那串文本
 * 贴回来之后引用真的回来了——否则"复制"只是把一串花括号塞给用户看。
 *
 * 用真 `paste` 事件驱动：ProseMirror 的粘贴只认真实事件，直接 `setContent` 测不出
 * 粘贴这条路通不通（实测过：改动之前粘完 DOM 里是 `<p>@skill{research} 你好</p>`）。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderComposer() {
  const sent: string[] = [];
  const view = render(
    <AppComposer
      workspaceId="ws"
      sandboxMode="workspace-write"
      placement="transcript"
      pendingSkill=""
      files={[]}
      workspaces={[]}
      dispatch={() => undefined}
      onSend={(payload) => sent.push(payload.text)}
      onStop={() => undefined}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
    />,
  );
  return { view, sent };
}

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

function editorOf(container: HTMLElement): Element {
  const editor = container.querySelector('[data-composer-input]');
  expect(editor).not.toBeNull();
  return editor as Element;
}

describe('粘贴引用文本', () => {
  it('技能 token 粘进来变成芯片', async () => {
    const { view } = renderComposer();

    pasteText(editorOf(view.container), '@skill{research} 你好');

    await waitFor(() => {
      const chip = view.container.querySelector('[data-mention-kind="skill"]');
      expect(chip?.getAttribute('data-mention-id')).toBe('research');
    });
  });

  it('文件 token 的标识与名字各归各位', async () => {
    const { view } = renderComposer();

    pasteText(editorOf(view.container), '读一下 @file{uploads/notes.md|notes.md} 再说');

    await waitFor(() => {
      const chip = view.container.querySelector('[data-mention-kind="file"]');
      expect(chip?.getAttribute('data-mention-id')).toBe('uploads/notes.md');
      expect(chip?.getAttribute('data-mention-label')).toBe('notes.md');
    });
  });

  it('一段里的多枚引用各自成芯片', async () => {
    const { view } = renderComposer();

    pasteText(
      editorOf(view.container),
      '@expert{local-claude-code|Claude Code} 按 @skill{research} 办',
    );

    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-mention-kind]')).toHaveLength(2);
    });
  });

  /**
   * **往返判据看的是提交出去的那一串**，不是屏幕上有几枚芯片：芯片画对了但序列化少一截，
   * 模型收到的仍然不是原句。
   */
  it('复制出的那串粘回来再发出去，与原句逐字一致', async () => {
    const original = '@skill{ai-nslide-skill} 制作 @file{a1|notes.md} 的摘要';
    const { view, sent } = renderComposer();

    pasteText(editorOf(view.container), original);
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-mention-kind]')).toHaveLength(2);
    });
    fireEvent.submit(view.container.querySelector('form')!);

    await waitFor(() => {
      expect(sent).toEqual([original]);
    });
  });

  it('多行消息往返一圈，换行不该翻倍', async () => {
    const original = '@skill{research} 帮我做三件事：\n1. A\n2. B';
    const { view, sent } = renderComposer();

    pasteText(editorOf(view.container), original);
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-mention-kind]')).toHaveLength(1);
    });
    fireEvent.submit(view.container.querySelector('form')!);

    await waitFor(() => {
      expect(sent).toEqual([original]);
    });
  });

  /**
   * **段落之间那个空行是内容的一部分。**
   *
   * 写 prompt 的人普遍用空行分段；把它压掉之后模型收到的是结构被抹平的另一段话，
   * 而屏幕上两侧都是 `white-space: pre-wrap`，看不出区别。
   */
  it('带空行的两段式消息往返一圈，空行还在', async () => {
    const original = '第一段\n\n第二段';
    const { view, sent } = renderComposer();

    pasteText(editorOf(view.container), original);
    await waitFor(() => {
      expect(editorOf(view.container).textContent).toContain('第二段');
    });
    fireEvent.submit(view.container.querySelector('form')!);

    await waitFor(() => {
      expect(sent).toEqual([original]);
    });
  });

  it('连着三个换行也不多不少', async () => {
    const original = 'A\n\n\nB';
    const { view, sent } = renderComposer();

    pasteText(editorOf(view.container), original);
    await waitFor(() => {
      expect(editorOf(view.container).textContent).toContain('B');
    });
    fireEvent.submit(view.container.querySelector('form')!);

    await waitFor(() => {
      expect(sent).toEqual([original]);
    });
  });

  /**
   * **从输入框复制出去的那一份也得对齐。**
   *
   * 这是同一条接缝的第四端：tiptap 的剪贴板序列化器缺省用两个换行接段落，不配的话
   * 用户选中一段带空行的正文按 Cmd+C，出去的每个空行都会膨胀。同一个应用里再粘回来
   * 走的是 HTML 那一路，所以这条从界面上完全看不出来——只有粘到终端、别的 app，
   * 或者用纯文本粘贴时才现形。
   */
  it('从输入框复制出去的纯文本，空行不膨胀', async () => {
    const original = '第一段\n\n第二段';
    const { view } = renderComposer();
    const editor = editorOf(view.container);

    pasteText(editor, original);
    await waitFor(() => {
      expect(editor.textContent).toContain('第二段');
    });
    fireEvent.keyDown(editor, { key: 'a', ctrlKey: true });

    expect(copyText(editor)).toBe(original);
  });

  it('没有引用的普通文本原样落进输入框', async () => {
    const { view, sent } = renderComposer();

    pasteText(editorOf(view.container), '这句话里有一对 {花括号} 但不是引用');
    await waitFor(() => {
      expect(editorOf(view.container).textContent).toContain('花括号');
    });
    fireEvent.submit(view.container.querySelector('form')!);

    await waitFor(() => {
      expect(sent).toEqual(['这句话里有一对 {花括号} 但不是引用']);
    });
  });
});
