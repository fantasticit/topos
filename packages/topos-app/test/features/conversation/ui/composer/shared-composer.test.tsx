import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ComposerEditor, ComposerSurface, type ComposerEditorHandle } from '@topos/ui/composer.js';

afterEach(cleanup);

it('共享编辑器恢复正文与引用，外部替换后继续编辑，不把换行提交为任务', async () => {
  const submit = vi.fn();
  let editor: ComposerEditorHandle | null = null;
  let replace!: (text: string) => void;
  let value = '';
  function Fixture() {
    const [text, setText] = useState('第一行\n@reference{source}\n最后一行');
    replace = setText;
    value = text;
    const ref = useRef<ComposerEditorHandle>(null);
    return (
      <ComposerSurface>
        <ComposerEditor
          controlled
          ref={ref}
          text={text}
          ariaLabel="任务内容"
          submitOnEnter={false}
          onChange={setText}
          onSubmit={submit}
          onReady={() => {
            editor = ref.current;
          }}
        />
      </ComposerSurface>
    );
  }
  render(<Fixture />);
  await waitFor(() => expect(editor?.serialized()).toBe('第一行\n@reference{source}\n最后一行'));
  act(() => replace('模板正文\n@reference{second}'));
  await waitFor(() => expect(editor?.serialized()).toBe('模板正文\n@reference{second}'));
  act(() => editor?.setText('连续输入一', true));
  act(() => editor?.setText('连续输入一二三', true));
  expect(value).toBe('连续输入一二三');
  act(() => editor?.insertMention({ kind: 'reference', id: 'selected', label: '所选资料' }));
  expect(value).toContain('@reference{selected}');
  const input = screen.getByRole('textbox');
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', isComposing: true, keyCode: 229 });
  expect(submit).not.toHaveBeenCalled();
});

it('共享编辑器在外部正文替换后拒绝旧选区凭证', async () => {
  let editor: ComposerEditorHandle | null = null;
  let replace!: (text: string) => void;
  function Fixture() {
    const [text, setText] = useState('初始草稿');
    replace = setText;
    const ref = useRef<ComposerEditorHandle>(null);
    return (
      <ComposerEditor
        controlled
        ref={ref}
        text={text}
        submitOnEnter={false}
        onChange={setText}
        onReady={() => {
          editor = ref.current;
        }}
      />
    );
  }
  render(<Fixture />);
  await waitFor(() => expect(editor?.serialized()).toBe('初始草稿'));
  const ticket = editor!.captureInput()!;
  expect(ticket).not.toBeNull();
  act(() => replace('替换后的草稿'));
  expect(editor!.applyInput(ticket, '迟到结果')).toBe(false);
  expect(editor!.serialized()).toBe('替换后的草稿');
});
