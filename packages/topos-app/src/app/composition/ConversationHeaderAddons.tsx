import { createPortal } from 'react-dom';
import { useConversationHeader } from '@/features/conversation/index.js';
import { ConversationToolMenu, type ConversationAppAction } from './ConversationToolMenu.js';

/** 顶栏只保留当前对话应用；正文扩展与目标操作在输入框之外承载。 */
export function ConversationHeaderAddons({
  actions,
}: {
  readonly actions: readonly ConversationAppAction[];
}) {
  const header = useConversationHeader();
  const primary = actions.filter(
    (action) => action.conversationMenu !== undefined && action.conversationMenu !== 'more',
  );
  return header.target
    ? createPortal(<ConversationToolMenu actions={primary} />, header.target)
    : null;
}
