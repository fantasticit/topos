import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { useComposerDraft } from '@/features/conversation/ui/composer/use-composer-draft.js';
afterEach(cleanup);
it('发送清空与输入承载卸载在同一轮发生，回到原会话不复活已发送草稿', () => {
  function Editor({ hide }: { hide: () => void }) {
    const draft = useComposerDraft('send-unmount');
    return (
      <>
        <input value={draft.draft} onChange={(event) => draft.setDraft(event.target.value)} />
        <button
          onClick={() => {
            hide();
            draft.setDraft('');
          }}
        >
          发送
        </button>
      </>
    );
  }
  let show!: () => void;
  function Host() {
    const [visible, setVisible] = useState(true);
    show = () => setVisible(true);
    return visible ? <Editor hide={() => setVisible(false)} /> : null;
  }
  const view = render(<Host />);
  fireEvent.change(view.getByRole('textbox'), { target: { value: '已发送' } });
  fireEvent.click(view.getByRole('button'));
  act(show);
  expect((view.getByRole('textbox') as HTMLInputElement).value).toBe('');
});

it('输入承载不卸载时仍按会话切换草稿，不串写正文或附件', () => {
  let select!: (key: string) => void;
  function Host() {
    const [key, setKey] = useState('r27e-a');
    select = setKey;
    const draft = useComposerDraft(key);
    return <input value={draft.draft} onChange={(event) => draft.setDraft(event.target.value)} />;
  }
  const view = render(<Host />);
  const editor = view.getByRole('textbox') as HTMLInputElement;
  fireEvent.change(editor, { target: { value: 'draft-a' } });
  act(() => select('r27e-b'));
  expect(editor.value).toBe('');
  fireEvent.change(editor, { target: { value: 'draft-b' } });
  act(() => select('r27e-a'));
  expect(editor.value).toBe('draft-a');
  act(() => select('r27e-b'));
  expect(editor.value).toBe('draft-b');
});
