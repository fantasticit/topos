import { EditorContent, useEditor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useRef } from 'react';

import {
  PLAIN_TEXT_BLOCK_SEPARATOR,
  plainTextClipboard,
} from '@topos/ui/shared/ui/plain-text-clipboard.js';

import styles from './asset-source-editor.module.css';

/**
 * Markdown 与专家 JSON 共用的正文编辑器。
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
    /*
     * 粘进来按单个换行拆段、复制出去按单个换行合段。**这一处最要紧**：这上面的
     * YAML 头、缩进、空行都是正文的一部分，而 ProseMirror 缺省的纯文本粘贴会把连续
     * 换行折成一次分割——把一份 Markdown 粘进来再保存，段落结构就这么落盘了。
     */
    coreExtensionOptions: plainTextClipboard.coreExtensionOptions,
    editorProps: {
      ...plainTextClipboard.editorProps,
      attributes: {
        class: styles.surface ?? '',
        'data-asset-body': 'true',
      },
    },
    onUpdate: ({ editor: current }) => {
      onChange.current(current.getText({ blockSeparator: PLAIN_TEXT_BLOCK_SEPARATOR }));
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
    const current = editor.getText({ blockSeparator: PLAIN_TEXT_BLOCK_SEPARATOR });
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
