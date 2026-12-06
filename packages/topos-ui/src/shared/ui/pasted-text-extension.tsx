import { Node } from '@tiptap/core';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import type { ReactNodeViewProps } from '@tiptap/react';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { useState } from 'react';

import { PastedTextBlock } from './PastedTextBlock.js';

/**
 * **长粘贴折叠成一枚文本块（U10）。**
 *
 * 节点只存原文，`renderText` 吐的也是原文——序列化、发送、草稿全都拿到逐字节的
 * 原文，折叠只是输入框里的长相。阈值超过才折叠：几行字照常进正文。
 */
export const PASTED_TEXT_MAX_LINES = 40;
export const PASTED_TEXT_MAX_CHARS = 4000;

export function foldsPastedText(text: string): boolean {
  return text.length > PASTED_TEXT_MAX_CHARS || text.split('\n').length > PASTED_TEXT_MAX_LINES;
}

export interface PastedTextOptions {
  /** 此刻要不要折叠（按输入框读，只有对话输入框开）。 */
  readonly enabled: () => boolean;
}

function PastedTextView(props: ReactNodeViewProps) {
  const text = String(props.node.attrs.text ?? '');
  const [open, setOpen] = useState(false);
  const range = () => {
    const from = props.getPos();
    return from === undefined ? undefined : { from, to: from + props.node.nodeSize };
  };
  return (
    <NodeViewWrapper as="span">
      <PastedTextBlock
        text={text}
        selected={props.selected}
        open={open}
        onOpenChange={setOpen}
        onSave={(next) => props.updateAttributes({ text: next })}
        onRemove={() => props.deleteNode()}
        onExpand={(next) => {
          const at = range();
          if (at === undefined) {
            return;
          }
          props.editor
            .chain()
            .focus()
            .insertContentAt(
              at,
              next.split('\n').map((line) => ({
                type: 'paragraph',
                ...(line === '' ? {} : { content: [{ type: 'text', text: line }] }),
              })),
            )
            .run();
        }}
      />
    </NodeViewWrapper>
  );
}

export function createPastedTextExtension(options: PastedTextOptions) {
  return Node.create({
    name: 'pastedText',
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    addAttributes() {
      return { text: { default: '' } };
    },
    parseHTML() {
      return [{ tag: 'span[data-pasted-text]' }];
    },
    renderHTML({ node }) {
      return ['span', { 'data-pasted-text': 'true' }, String(node.attrs.text ?? '')];
    },
    renderText({ node }) {
      return String(node.attrs.text ?? '');
    },
    addKeyboardShortcuts() {
      return {
        /*
         * 光标紧跟在文本块后面时，第一下退格只选中它，第二下才删——一整段几百行的
         * 原文一键没了，用户来不及看清删的是什么。
         */
        Backspace: ({ editor }) => {
          const { selection } = editor.state;
          if (!selection.empty) {
            return false;
          }
          const before = selection.$from.nodeBefore;
          if (before?.type.name !== this.name) {
            return false;
          }
          const at = selection.from - before.nodeSize;
          editor.view.dispatch(
            editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)),
          );
          return true;
        },
      };
    },
    addProseMirrorPlugins() {
      const type = this.type;
      return [
        new Plugin({
          key: new PluginKey('pastedTextFold'),
          props: {
            handlePaste(view, event) {
              const text = event.clipboardData?.getData('text/plain') ?? '';
              if (!options.enabled() || !foldsPastedText(text)) {
                return false;
              }
              event.preventDefault();
              const normalized = text.replace(/\r\n?/g, '\n');
              view.dispatch(
                view.state.tr
                  .replaceSelectionWith(type.create({ text: normalized }))
                  .scrollIntoView(),
              );
              return true;
            },
          },
        }),
      ];
    },
    addNodeView() {
      return ReactNodeViewRenderer(PastedTextView, { as: 'span' });
    },
  });
}
