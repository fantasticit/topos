import { Node, mergeAttributes, nodePasteRule } from '@tiptap/core';
import type { ReactNodeViewProps } from '@tiptap/react';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';

import {
  mentionOfToken,
  mentionTokenRegex,
  serializeMention,
  type Mention,
  type MentionKind,
} from '../lib/mention.js';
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
    /**
     * **粘进来的 `@kind{...}` 也得还原成芯片。**
     *
     * `renderText` 把芯片写成这套文法，转录里的复制按钮交出去的就是它；不认粘贴的话，
     * 那串文本贴回输入框只是一行花括号——用户看见的是"复制"，拿到的是一句发不出同样
     * 效果的话，而屏幕上读起来跟原句一模一样。
     *
     * 认不出的 `@kind{}`（空标识、不在本文法里的种类）留在正文里，不造空芯片。
     */
    addPasteRules() {
      return [
        nodePasteRule({
          find: mentionTokenRegex(),
          type: this.type,
          getAttributes: (match) => {
            const mention = mentionOfToken(match[1], match[2]);
            return mention === undefined ? false : { ...mention };
          },
        }),
      ];
    },
    addNodeView() {
      return ReactNodeViewRenderer(MentionNodeView, { as: 'span' });
    },
  });
}
