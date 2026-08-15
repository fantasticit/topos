import { useEffect, useRef } from 'react';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';

import styles from './composer-editor.module.css';

export function ComposerEditor(props: {
  text: string;
  onChange: (text: string) => void;
  onSubmit?: () => void;
  submitOnEnter?: boolean;
}) {
  const options = useRef({
    onSubmit: props.onSubmit,
    submitOnEnter: props.submitOnEnter !== false,
  });
  options.current = {
    onSubmit: props.onSubmit,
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
        placeholder: '今天帮你做些什么？ @ 引用对话文件，/ 调用技能与指令',
      }),
    ],
    editorProps: {
      attributes: {
        class: styles.editor ?? '',
        'data-composer-input': 'true',
      },
      handleKeyDown(_view, event) {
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
