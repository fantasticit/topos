import { Avatar, Button, Dropdown } from 'antd';
import { ChatCircle, DotsThree, Smiley } from '@phosphor-icons/react';
import type { Companion, Message } from '../types.js';
import styles from './surface.module.css';

export function Messages(props: {
  viewerId: string;
  messages: Message[];
  companions: Companion[];
  reactions: { messageId: string; reaction: string }[];
  onQuote: (message: Message) => void;
  onTransfer: (message: Message) => void;
  onThread: ((message: Message) => void) | undefined;
  onReact: (message: Message, active: boolean) => void;
}) {
  return (
    <div className={styles.messages ?? ''}>
      {props.messages.map((message) => {
        const sender = props.companions.find((one) => one.id === message.senderId);
        const reacted = props.reactions.some(
          (one) => one.messageId === message.id && one.reaction === 'agree',
        );
        return (
          <article
            key={message.id}
            className={styles.message ?? ''}
            data-role={message.senderId === props.viewerId ? 'user' : 'assistant'}
          >
            {message.senderId !== props.viewerId ? (
              <div className={styles.messageMeta ?? ''}>
                <Avatar size={28}>{sender?.name.slice(0, 1) ?? '伙'}</Avatar>
                <strong>{sender?.name ?? '已归档伙伴'}</strong>
                <time>{time(message.createdAt)}</time>
              </div>
            ) : null}
            {message.quote ? <blockquote>{message.quote.excerpt}</blockquote> : null}
            <div className={styles.messageBody ?? ''}>{message.text}</div>
            {message.senderId === props.viewerId ? (
              <time className={styles.userTime ?? ''}>{time(message.createdAt)}</time>
            ) : null}
            <div className={styles.messageActions ?? ''}>
              {props.onThread ? (
                <Button
                  size="small"
                  type="text"
                  aria-label="打开话题"
                  data-topic-trigger={message.id}
                  icon={<ChatCircle size={16} />}
                  onClick={() => props.onThread?.(message)}
                />
              ) : null}
              <Button
                size="small"
                type="text"
                aria-label={reacted ? '撤销回应' : '回应'}
                icon={<Smiley size={16} />}
                onClick={() => props.onReact(message, !reacted)}
              />
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'quote', label: '引用到输入框' },
                    ...(sender ? [{ key: 'transfer', label: '转交给伙伴' }] : []),
                  ],
                  onClick: ({ key }) =>
                    key === 'transfer' ? props.onTransfer(message) : props.onQuote(message),
                }}
              >
                <Button
                  size="small"
                  type="text"
                  aria-label="更多消息操作"
                  icon={<DotsThree size={18} />}
                />
              </Dropdown>
            </div>
            {reacted ? (
              <Button size="small" onClick={() => props.onReact(message, false)}>
                已赞同
              </Button>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}
function time(value: number) {
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(
    new Date(value),
  );
}
