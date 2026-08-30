import { createRef } from 'react';
import { createUiReactRoot } from '@topos/ui-extension/react';
import type { UiMessageEditor, UiMessageEditorInput } from '@topos/ui-extension';
import { ComposerEditor, type ComposerEditorHandle } from './ComposerEditor.js';

/** 消息型富文本控件；只公开编辑操作，不暴露 Tiptap 或宿主状态。 */
export const uiMessageEditor: UiMessageEditor = {
  mount(container, initial) {
    const root = createUiReactRoot(container);
    const editor = createRef<ComposerEditorHandle>();
    let disposed = false;
    const update = (input: UiMessageEditorInput): void => {
      if (disposed) {
        throw new Error('消息编辑器已释放');
      }
      root.render(
        <ComposerEditor
          ref={editor}
          text={input.text}
          ariaLabel={input.label}
          onChange={input.onChange}
          sendShortcut="enter"
          {...(input.placeholder === undefined ? {} : { placeholder: input.placeholder })}
          {...(input.editable === undefined ? {} : { editable: input.editable })}
          {...(input.submitOnEnter === undefined ? {} : { submitOnEnter: input.submitOnEnter })}
          {...(input.onSubmit === undefined ? {} : { onSubmit: input.onSubmit })}
          {...(input.onKey === undefined ? {} : { onKey: input.onKey })}
          {...(input.onReady === undefined ? {} : { onReady: input.onReady })}
        />,
      );
    };
    update(initial);
    return {
      update,
      focus: () => editor.current?.focus(),
      setText: (text) => editor.current?.setText(text),
      dispose() {
        if (!disposed) {
          disposed = true;
          root.unmount();
        }
      },
    };
  },
};
