import { EditorContent, useEditor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useRef } from 'react';

import styles from './asset-source-editor.module.css';

/**
 * 技能源码与专家 JSON 共用的正文编辑器。
 *
 * 必须按行保真：YAML 头、缩进、空行都是正文的一部分。因此关掉 StarterKit 里会把
 * `#` / `-` 吃成标题和列表的那些节点，只留下段落。
 */
export function AssetSourceEditor(props: {
  text: string;
  onChange: (text: string) => void;
  readOnly?: boolean | undefined;
}) {
  const onChange = useRef(props.onChange);
  onChange.current = props.onChange;
  const editor = useEditor({
    immediatelyRender: false,
    editable: !props.readOnly,
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        codeBlock: false,
        code: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        listKeymap: false,
        horizontalRule: false,
        link: false,
        bold: false,
        italic: false,
        strike: false,
        underline: false,
        trailingNode: false,
      }),
    ],
    content: sourceDocOf(props.text),
    editorProps: {
      attributes: {
        class: styles.surface ?? '',
        'data-asset-body': 'true',
      },
    },
    onUpdate: ({ editor: current }) => {
      onChange.current(current.getText({ blockSeparator: '\n' }));
    },
    onCreate: ({ editor: current }) => {
      if (!props.readOnly) {
        current.commands.focus('end');
      }
    },
  });
  useEffect(() => {
    if (editor === null) {
      return;
    }
    const current = editor.getText({ blockSeparator: '\n' });
    if (current === props.text) {
      return;
    }
    editor.commands.setContent(sourceDocOf(props.text), { emitUpdate: false });
  }, [editor, props.text]);
  return (
    <div className={styles.host} data-asset-source={props.text}>
      {editor === null ? null : <EditorContent editor={editor} />}
    </div>
  );
}

function sourceDocOf(text: string): JSONContent {
  const lines = text.split('\n');
  return {
    type: 'doc',
    content: lines.map((line) =>
      line === ''
        ? { type: 'paragraph' }
        : { type: 'paragraph', content: [{ type: 'text', text: line }] },
    ),
  };
}
