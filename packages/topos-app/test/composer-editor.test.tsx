import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { ComposerEditor, type ComposerEditorHandle } from '@/ComposerEditor.js';

afterEach(() => {
  cleanup();
});

describe('ComposerEditor', () => {
  it('插入 skill 节点后 serialized 含 @skill{id}', async () => {
    const handle = createRef<ComposerEditorHandle>();
    render(<ComposerEditor ref={handle} text="" onChange={() => undefined} />);
    await waitFor(() => {
      expect(handle.current).not.toBeNull();
    });
    handle.current?.insertMention({ kind: 'skill', id: 'research', label: 'research' });
    await waitFor(() => {
      expect(handle.current?.serialized()).toContain('@skill{research}');
    });
    expect(document.querySelector('[data-mention-kind="skill"]')).not.toBeNull();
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
