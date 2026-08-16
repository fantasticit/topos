import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import type { ReactNodeViewProps } from '@tiptap/react';

import { MentionChip } from './MentionChip.js';
import { serializeMention, type Mention, type MentionKind } from './mention.js';

function mentionOf(attrs: Record<string, unknown>): Mention {
  return {
    kind: attrs.kind as MentionKind,
    id: String(attrs.id ?? ''),
    label: String(attrs.label ?? ''),
  };
}

function MentionNodeView(props: ReactNodeViewProps) {
  return (
    <NodeViewWrapper as="span">
      <MentionChip mention={mentionOf(props.node.attrs)} editable={props.editor.isEditable} />
    </NodeViewWrapper>
  );
}

export function createMentionExtension() {
  return Node.create({
    name: 'mention',
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    addAttributes() {
      return {
        kind: { default: 'skill' },
        id: { default: '' },
        label: { default: '' },
      };
    },
    parseHTML() {
      return [{ tag: 'span[data-mention-kind]' }];
    },
    renderHTML({ HTMLAttributes, node }) {
      const mention = mentionOf(node.attrs);
      return [
        'span',
        mergeAttributes(HTMLAttributes, {
          'data-mention-kind': mention.kind,
          'data-mention-id': mention.id,
          'data-mention-label': mention.label,
        }),
        mention.label,
      ];
    },
    renderText({ node }) {
      return serializeMention(mentionOf(node.attrs));
    },
    addNodeView() {
      return ReactNodeViewRenderer(MentionNodeView, { as: 'span' });
    },
  });
}
