import { cleanup, render, waitFor } from '@testing-library/react';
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
});
