import type { Editor, JSONContent } from '@tiptap/core';
import type { Mention } from '@/shared/lib/mention.js';
import { segmentsOf } from '@/shared/lib/mention.js';

export function composerDocument(text: string, references = true) {
  return {
    type: 'doc',
    content: text.split('\n').map((line) => {
      const parts = references ? segmentsOf(line) : [{ type: 'text' as const, text: line }];
      const content = parts.flatMap<JSONContent>((part) => {
        if (part.type === 'mention') {
          return [{ type: 'mention', attrs: { ...part.mention } }];
        }
        return part.text === '' ? [] : [{ type: 'text', text: part.text }];
      });
      return { type: 'paragraph', ...(content.length === 0 ? {} : { content }) };
    }),
  };
}

/** 执行者是消息首部地址；替换地址时保留正文和已有文件节点。 */
export function replaceEditorRecipient(editor: Editor, trigger: number, mention?: Mention): void {
  const transaction = editor.state.tr;
  const at = editor.state.selection.from;
  if (trigger > 0) {
    transaction.deleteRange(at - trigger, at);
  }
  const spans: { from: number; to: number }[] = [];
  transaction.doc.descendants((node, position, parent, index) => {
    if (node.type.name !== 'mention' || node.attrs.kind !== 'agent') {
      return;
    }
    const space = parent?.maybeChild(index + 1)?.text?.startsWith(' ') === true ? 1 : 0;
    spans.push({ from: position, to: position + node.nodeSize + space });
  });
  for (const span of spans.reverse()) {
    transaction.deleteRange(span.from, span.to);
  }
  if (mention !== undefined) {
    const type = editor.schema.nodes.mention;
    if (type === undefined) {
      throw new Error('编辑器未装配引用节点。');
    }
    transaction.insert(1, type.create({ ...mention, kind: 'agent' }));
    transaction.insertText(' ', 2);
  }
  editor.view.dispatch(transaction);
  editor.commands.focus('end');
}
