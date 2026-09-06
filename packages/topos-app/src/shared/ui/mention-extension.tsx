import { Node, mergeAttributes } from '@tiptap/core';
import type { ReactNodeViewProps } from '@tiptap/react';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';

import { serializeMention, type Mention, type MentionKind } from '../lib/mention.js';
import { MentionChip } from './MentionChip.js';

function mentionOf(attrs: Record<string, unknown>): Mention {
  return {
    kind: attrs.kind as MentionKind,
    id: String(attrs.id ?? ''),
    label: String(attrs.label ?? ''),
  };
}

function MentionNodeView(props: ReactNodeViewProps) {
  const mention = mentionOf(props.node.attrs);
  const onOpenFile = (props.extension.options as { onOpenFile?: (id: string) => void }).onOpenFile;
  const onOpen = mention.kind === 'file' ? onOpenFile : undefined;
  return (
    <NodeViewWrapper as="span">
      <MentionChip
        mention={mention}
        editable={props.editor.isEditable}
        {...(onOpen === undefined ? {} : { onOpen })}
      />
    </NodeViewWrapper>
  );
}

export function createMentionExtension(options: { onOpenFile?: (id: string) => void } = {}) {
  return Node.create({
    addOptions() {
      return options;
    },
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
