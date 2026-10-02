import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  ComposerEditor,
  type ComposerEditorHandle,
} from '@/features/conversation/ui/composer/ComposerEditor.js';

afterEach(() => {
  cleanup();
});

describe('ComposerEditor', () => {
  it('插入专家引用后 serialized 含结构化标记', async () => {
    const handle = createRef<ComposerEditorHandle>();
    render(<ComposerEditor ref={handle} text="" onChange={() => undefined} />);
    await waitFor(() => {
      expect(handle.current).not.toBeNull();
    });
    handle.current?.insertMention({ kind: 'expert', id: 'researcher', label: 'researcher' });
    await waitFor(() => {
      expect(handle.current?.serialized()).toContain('@expert{researcher}');
    });
    expect(document.querySelector('[data-mention-kind="expert"]')).not.toBeNull();
  });

  /**
   * **正文后面那个 `/xxx` 也要被整枚吃掉，而前面的字一个不少。**
   *
   * 这一条是「有文字后 `/` 唤不起清单」那个 bug 的另一半：针认出来了，选中之后
   * 还得把 `/re` 这三个字符从正文里换成芯片。少了它，输入框里会留下
   * `汇总 /re` 加一枚芯片——那三个字符会原样发给模型。
   */
  it('正文后的尾随 /needle 被 mention 替换掉，前面的字留着', async () => {
    const user = userEvent.setup();
    const handle = createRef<ComposerEditorHandle>();
    render(<ComposerEditor ref={handle} text="" onChange={() => undefined} />);
    await waitFor(() => {
      expect(handle.current).not.toBeNull();
    });
    await user.click(document.querySelector('[data-composer-input]')!);
    await user.keyboard('汇总 /re');
    handle.current?.insertMention({ kind: 'expert', id: 'researcher', label: 'researcher' });

    await waitFor(() => {
      expect(handle.current?.serialized() ?? '').toBe('汇总 @expert{researcher}');
    });
  });

  /**
   * **已经在正文里的芯片不许在下一次插入时变回源码。**
   *
   * `insertMention` 从前是整份 `setContent` 重建：`editor.getText()` 会把已有的
   * mention 节点序列化成结构化标记，再原样当**纯文本**塞回去——屏幕上那枚芯片当场
   * 变成一串源码。一次只插一枚的时候看不出来，第二枚一插就现形。
   */
  it('连插两枚，第一枚仍是芯片而不是源码', async () => {
    const handle = createRef<ComposerEditorHandle>();
    render(<ComposerEditor ref={handle} text="" onChange={() => undefined} />);
    await waitFor(() => {
      expect(handle.current).not.toBeNull();
    });
    handle.current?.insertMention({ kind: 'expert', id: 'researcher', label: 'researcher' });
    handle.current?.insertMention({ kind: 'file', id: 'notes', label: 'notes.md' });

    await waitFor(() => {
      expect(document.querySelectorAll('[data-mention-kind]')).toHaveLength(2);
    });
    expect(handle.current?.serialized() ?? '').toBe('@expert{researcher}@file{notes|notes.md}');
  });

  it('正文后的尾随 @ 被 mention 替换掉', async () => {
    const user = userEvent.setup();
    const handle = createRef<ComposerEditorHandle>();
    render(<ComposerEditor ref={handle} text="" onChange={() => undefined} />);
    await waitFor(() => {
      expect(handle.current).not.toBeNull();
    });
    await user.click(document.querySelector('[data-composer-input]')!);
    await user.keyboard('hello @');
    handle.current?.insertMention({ kind: 'file', id: 'a1', label: 'notes.bin' });
    await waitFor(() => {
      const text = handle.current?.serialized() ?? '';
      expect(text).toContain('@file{a1|notes.bin}');
      expect(text).not.toMatch(/@@file/);
    });
  });
});
