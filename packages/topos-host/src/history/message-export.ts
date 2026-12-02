import type { ToposHost } from '../host.js';
import type { TaskRef } from '../task-metadata.js';
import { preferenceError } from '../preference-documents.js';
import { readTaskHistory, type MessageAnchor } from './history-read.js';
/** 图像光栅化由界面负责；这里只交付当前用户可见、版本固定的正文与附件引用。 */
export async function readMessageExport(host: ToposHost, ref: TaskRef, anchor: MessageAnchor) {
  const history = await readTaskHistory(host, ref);
  if (history.historyRevision !== anchor.historyRevision) {
    throw preferenceError('HISTORY_CONFLICT');
  }
  const message = history.messages.find(
    (m) => m.anchor.messageId === anchor.messageId && m.anchor.seq === anchor.seq,
  );
  if (message === undefined) {
    throw preferenceError('HISTORY_ANCHOR');
  }
  return {
    ref,
    anchor: message.anchor,
    role: message.role,
    text: message.text,
    attachments: message.attachments ?? [],
    onlineSharing: 'unconnected' as const,
  };
}
