import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';

import type { Mention } from './mention.js';
import { createMentionExtension } from './mention-extension.js';
import styles from './composer-editor.module.css';

export interface ComposerEditorHandle {
  insertMention(mention: Mention): void;
  serialized(): string;
  clear(): void;
}

export function ComposerEditor(props: {
  text: string;
  onChange: (text: string) => void;
  onSubmit?: () => void;
  onKey?: (event: KeyboardEvent) => boolean;
  submitOnEnter?: boolean;
  ref?: Ref<ComposerEditorHandle | null>;
}) {
  const options = useRef({
    onSubmit: props.onSubmit,
    onKey: props.onKey,
    submitOnEnter: props.submitOnEnter !== false,
  });
  options.current = {
    onSubmit: props.onSubmit,
    onKey: props.onKey,
    submitOnEnter: props.submitOnEnter !== false,
  };
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        codeBlock: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        horizontalRule: false,
        link: false,
      }),
      Placeholder.configure({
        placeholder: '今天帮你做些什么？ @ 引用对话文件，/ 调用技能与专家',
      }),
      createMentionExtension(),
    ],
    editorProps: {
      attributes: {
        class: styles.editor ?? '',
        'data-composer-input': 'true',
      },
      handleKeyDown(_view, event) {
        if (options.current.onKey?.(event) === true) {
          return true;
        }
        if (event.key !== 'Enter' || event.shiftKey || !options.current.submitOnEnter) {
          return false;
        }
        event.preventDefault();
        options.current.onSubmit?.();
        return true;
      },
    },
    onUpdate: ({ editor: current }) => {
      props.onChange(current.getText());
    },
  });

  /*
   * 显式给出类型参数。`props.ref` 是 `Ref<ComposerEditorHandle | null>`，而推断
   * 会把 `T` 收窄成 `ComposerEditorHandle`——于是编辑器还没挂载时那条合法的
   * `return null` 通不过编译（`tsc -p tsconfig.build.json` 当场失败，`vite build`
   * 走不到）。
   */
  useImperativeHandle<ComposerEditorHandle | null, ComposerEditorHandle | null>(
    props.ref,
    () => {
      if (editor === null) {
        return null;
      }
      return {
        insertMention(mention: Mention) {
          const text = editor.getText();
          const node = { type: 'mention' as const, attrs: mention };
          if (/^\/\S*$/.test(text)) {
            editor.commands.setContent({
              type: 'doc',
              content: [{ type: 'paragraph', content: [node] }],
            });
            return;
          }
          if (text.endsWith('@')) {
            const kept = text.slice(0, -1);
            editor.commands.setContent({
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: kept === '' ? [node] : [{ type: 'text', text: kept }, node],
                },
              ],
            });
            return;
          }
          editor.chain().focus().insertContent(node).run();
        },
        serialized() {
          return editor.getText();
        },
        clear() {
          editor.commands.clearContent();
        },
      };
    },
    [editor],
  );

  useEffect(() => {
    if (editor === null) {
      return;
    }
    if (props.text === '' && editor.getText() !== '') {
      editor.commands.clearContent();
    }
  }, [editor, props.text]);

  return (
    <>
      <input type="hidden" name="text" value={props.text} readOnly />
      <EditorContent editor={editor} className={styles.host ?? ''} />
    </>
  );
}
