import { MarkdownBody } from '@topos/ui/shared/ui/MarkdownBody.js';
import { ProcessDisclosure } from './ProcessDisclosure.js';
import type { CompanionPort } from './port.js';
import { Button, Dropdown } from 'antd';
import { Check, Copy, Ellipsis, MessagesSquare } from '@topos/ui/shared/ui/icons.js';
import { MessageSpeechAction } from '@topos/ui/shared/ui/MessageSpeechAction.js';
import { useState } from 'react';
import type { Companion, Message, Turn } from '../types.js';
import styles from './surface.module.css';

export function Messages(props: {
  viewerId: string;
  turns: Turn[];
  port: CompanionPort;
  messages: Message[];
  companions: Companion[];
  reactions: { messageId: string; reaction: string }[];
  onQuote: (message: Message) => void;
  onThread: ((message: Message) => void) | undefined;
  onReact: (message: Message, active: boolean) => void;
}) {
  const [copied, setCopied] = useState('');
  const [copyError, setCopyError] = useState(false);
  const copy = async (message: Message) => {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopied(message.id);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
  };
  return (
    <div className={styles.messages ?? ''}>
      {copyError ? <p role="alert">复制未完成，请选择正文后复制。</p> : null}
      {props.messages.map((message) => (
        <article
          key={message.id}
          data-wallpaper-surface
          className={styles.message ?? ''}
          data-role={message.senderId === props.viewerId ? 'user' : 'assistant'}
        >
          {message.quote ? <blockquote>{message.quote.excerpt}</blockquote> : null}
          {message.turnId && props.turns.find((one) => one.id === message.turnId) ? (
            <ProcessDisclosure
              turn={props.turns.find((one) => one.id === message.turnId)!}
              port={props.port}
            />
          ) : null}
          <div className={styles.messageBody ?? ''}>
            {message.senderId === props.viewerId ? (
              message.text
            ) : (
              <MarkdownBody text={message.text} live={false} />
            )}
          </div>
          <div className={styles.messageActions ?? ''}>
            <Button
              size="small"
              type="text"
              aria-label={copied === message.id ? '已复制' : '复制消息'}
              icon={copied === message.id ? <Check size={14} /> : <Copy size={14} />}
              onClick={() => void copy(message)}
            />
            <Button
              size="small"
              type="text"
              aria-label="评论"
              icon={<MessagesSquare size={14} />}
              onClick={() => (props.onThread ? props.onThread(message) : props.onQuote(message))}
            />
            <MessageSpeechAction text={message.text} />
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'quote', label: '引用到输入框' },
                  ...(props.onThread
                    ? [
                        {
                          key: 'thread',
                          label: '查看评论',
                          onClick: () => props.onThread?.(message),
                        },
                      ]
                    : []),
                ],
                onClick: ({ key }) => {
                  if (key === 'quote') {
                    props.onQuote(message);
                  }
                },
              }}
            >
              <Button
                size="small"
                type="text"
                aria-label="更多消息操作"
                icon={<Ellipsis size={14} />}
              />
            </Dropdown>
          </div>
        </article>
      ))}
    </div>
  );
}
