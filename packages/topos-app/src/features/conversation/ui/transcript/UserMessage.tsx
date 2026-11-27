import { HistoryEditableMessage } from './HistoryEditor.js';
import type { ReactNode } from 'react';

import { splitAttachments } from '@/features/conversation/model/attachments/attachment-text.js';
import { AttachmentCards } from '@/features/conversation/ui/attachments/AttachmentCards.js';
import { MentionText } from '@/shared/ui/MentionText.js';

export function UserMessage(props: { text: string; onOpenFile?: (id: string) => void }): ReactNode {
  const { body, attachments } = splitAttachments(props.text);
  return (
    <HistoryEditableMessage>
      <AttachmentCards
        attachments={attachments}
        {...(props.onOpenFile === undefined ? {} : { onOpen: props.onOpenFile })}
      />
      {body === '' ? null : (
        <span>
          <MentionText
            text={body}
            {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
          />
        </span>
      )}
    </HistoryEditableMessage>
  );
}

export function hydrateUserText(text: string): string {
  return text;
}
