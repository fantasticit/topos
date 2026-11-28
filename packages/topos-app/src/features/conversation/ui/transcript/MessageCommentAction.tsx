import { useContext } from 'react';
import { Button } from 'antd';
import { MessageSquare } from 'lucide-react';
import { IdentityMessageAction } from './IdentityMessageAction.js';
import { useSessionIdentity, MessageReplyContext } from '../session-presentation-context.js';
import { useTaskRuntime } from '../tasks/TaskRuntime.js';

/** 身份所有者提供评论目标；其余会话将原文引用到现有输入框。 */
export function MessageCommentAction({
  text,
  messageId,
}: {
  text: string | (() => string);
  messageId: string;
}) {
  const identity = useSessionIdentity();
  const runtime = useTaskRuntime();
  const reply = useContext(MessageReplyContext) ?? runtime.prefill;
  const body = () => (typeof text === 'function' ? text() : text);
  if (identity?.messageAction) {
    return <IdentityMessageAction messageId={messageId} text={body} />;
  }
  return (
    <Button
      type="text"
      aria-label="评论"
      icon={<MessageSquare size={14} />}
      onClick={() => reply(`> ${body().replace(/\n/gu, '\n> ')}\n\n`)}
    />
  );
}
