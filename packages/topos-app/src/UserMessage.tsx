import { useRef } from 'react';
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';

import { parseMentions, segmentsOf, serializeMention } from './mention.js';
import { createMentionExtension } from './mention-extension.js';
import { skillCapsuleOf } from './slash.js';
import styles from './user-message.module.css';

export function UserMessage(props: { text: string; onOpenFile?: (id: string) => void }) {
  const hydrated = hydrateUserText(props.text);
  if (parseMentions(hydrated).length === 0) {
    return props.text;
  }
  return (
    <ReadOnlyMentions
      text={hydrated}
      fallback={props.text}
      {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
    />
  );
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

/*
 * 标成 tiptap 自己的 `JSONContent`。不标的话两段分支各自推出一个具体形状，
 * `flatMap` 把它们并成「两种数组的联合」而不是「联合的数组」，随后 `content:`
 * 那一处就不再是 `Content`——`tsc -p tsconfig.build.json` 当场失败，
 * 而 `vite build` 根本走不到。
 */
function docOf(text: string): JSONContent {
  const content: JSONContent[] = segmentsOf(text).flatMap((part): JSONContent[] => {
    if (part.type === 'text') {
      return part.text === '' ? [] : [{ type: 'text', text: part.text }];
    }
    return [{ type: 'mention', attrs: part.mention }];
  });
  return {
    type: 'doc',
    content: [{ type: 'paragraph', content }],
  };
}

function ReadOnlyMentions(props: {
  text: string;
  fallback: string;
  onOpenFile?: (id: string) => void;
}) {
  const onOpenFileRef = useRef(props.onOpenFile);
  onOpenFileRef.current = props.onOpenFile;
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
      createMentionExtension(
        props.onOpenFile === undefined
          ? {}
          : {
              onOpenFile: (id) => {
                onOpenFileRef.current?.(id);
              },
            },
      ),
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
