import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';

import { parseMentions, segmentsOf, serializeMention } from './mention.js';
import { createMentionExtension } from './mention-extension.js';
import { skillCapsuleOf } from './slash.js';
import styles from './user-message.module.css';

export function UserMessage(props: { text: string }) {
  const hydrated = hydrateUserText(props.text);
  if (parseMentions(hydrated).length === 0) {
    return props.text;
  }
  return <ReadOnlyMentions text={hydrated} fallback={props.text} />;
}

function hydrateUserText(text: string): string {
  if (parseMentions(text).length > 0) {
    return text;
  }
  const capsule = skillCapsuleOf(text);
  if (capsule === undefined) {
    return text;
  }
  const token = serializeMention({
    kind: 'skill',
    id: capsule.skillId,
    label: capsule.skillId,
  });
  return capsule.rest === '' ? token : `${token} ${capsule.rest}`;
}

function docOf(text: string) {
  const content = segmentsOf(text).flatMap((part) => {
    if (part.type === 'text') {
      return part.text === '' ? [] : [{ type: 'text' as const, text: part.text }];
    }
    return [{ type: 'mention' as const, attrs: part.mention }];
  });
  return {
    type: 'doc',
    content: [{ type: 'paragraph', content }],
  };
}

function ReadOnlyMentions(props: { text: string; fallback: string }) {
  const editor = useEditor({
    immediatelyRender: false,
    editable: false,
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
      createMentionExtension(),
    ],
    content: docOf(props.text),
    editorProps: {
      attributes: {
        class: styles.editor ?? '',
      },
    },
  });
  if (editor === null) {
    return props.fallback;
  }
  return <EditorContent editor={editor} />;
}
