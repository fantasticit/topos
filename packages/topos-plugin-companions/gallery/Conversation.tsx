import { useLayoutEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Dropdown, Input, Select, Space, Tooltip } from 'antd';
import { ArrowUp, ChatCircle, DotsThree, X, Plus, Smiley } from '@phosphor-icons/react';
import {
  GROUP_MESSAGES,
  MAIN_MESSAGES,
  type ChatMessage,
  type Screen,
  type ViewState,
} from './fixtures.js';
import { CompanionAvatar } from './CompanionAvatar.js';
import { CompanionHeader } from './CompanionHeader.js';
import { StateView } from './StateView.js';
import styles from './preview.module.css';

type ChatScreen = 'main' | 'group' | 'direct';
const DETAILS = {
  main: ['文档助理', '主对话 · 本机保存'],
  group: ['交付讨论', '你、文档助理、研究助理'],
  direct: ['伙伴间私聊', '文档助理 → 研究助理 · 由你确认转交'],
} as const;
export function Conversation({
  screen,
  state,
  reset,
  navigate,
}: {
  screen: ChatScreen;
  state: ViewState;
  reset: () => void;
  navigate: (screen: Screen) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages(screen));
  const [draft, setDraft] = useState('');
  const [thread, setThread] = useState<ChatMessage | null>(null);
  const [reaction, setReaction] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState('');
  const opener = useRef<string | null>(null);
  const transcript = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (thread !== null || opener.current === null) {
      return;
    }
    const target = Array.from(
      transcript.current?.querySelectorAll<HTMLElement>('[data-topic-trigger]') ?? [],
    ).find((node) => node.dataset.topicTrigger === opener.current);
    target?.focus({ preventScroll: true });
    opener.current = null;
  }, [thread]);
  const [title, subtitle] = DETAILS[screen];
  const disabled = state === 'disconnected' || state === 'loading' || state === 'failed';
  const closeThread = () => {
    setThread(null);
  };
  const send = () => {
    if (!draft.trim()) {
      return;
    }
    setMessages((current) => [
      ...current,
      {
        id: `local-${current.length}`,
        role: 'user',
        author: '你',
        text: draft.trim(),
        time: '刚刚',
      },
    ]);
    setDraft('');
    setNotice('已加入当前预览。');
  };
  return (
    <div className={styles.page ?? ''}>
      <CompanionHeader title={title} subtitle={subtitle} navigate={navigate} />
      <div className={styles.chatColumns ?? ''}>
        <section className={styles.chat ?? ''} data-thread-open={thread !== null}>
          {state === 'disconnected' ? (
            <Alert
              banner
              type="warning"
              showIcon
              title="模型未连接，历史记录仍可查看。请在伙伴资料中选择可用模型。"
            />
          ) : null}
          {screen === 'direct' ? (
            <div className={styles.handoff ?? ''}>
              <Space wrap>
                <span>发起方</span>
                <Select
                  aria-label="发起伙伴"
                  defaultValue="reader"
                  options={[{ value: 'reader', label: '文档助理' }]}
                />
                <span>接收方</span>
                <Select
                  aria-label="接收伙伴"
                  defaultValue="researcher"
                  options={[{ value: 'researcher', label: '研究助理' }]}
                />
              </Space>
              <p>转交选中的内容一次，接收方不会自动继续转交。</p>
            </div>
          ) : null}
          <div className={styles.transcript ?? ''} ref={transcript}>
            {state === 'loading' || state === 'failed' || state === 'empty' ? (
              <StateView state={state} reset={reset} emptyTitle="开始这段对话" />
            ) : (
              <div className={styles.messages ?? ''}>
                {messages
                  .filter((message) => message.id !== thread?.id)
                  .map((message) => (
                    <article
                      key={message.id}
                      className={styles.message ?? ''}
                      data-role={message.role}
                    >
                      {message.role === 'assistant' ? (
                        <div className={styles.messageMeta ?? ''}>
                          <CompanionAvatar name={message.author} size={28} />
                          <strong>{message.author}</strong>
                          <time>{message.time}</time>
                        </div>
                      ) : null}
                      <div className={styles.messageBody ?? ''}>{message.text}</div>
                      {message.role === 'user' ? (
                        <time className={styles.userTime}>{message.time}</time>
                      ) : null}
                      <div className={styles.messageActions ?? ''}>
                        <Tooltip title="打开话题">
                          <Button
                            type="text"
                            size="small"
                            icon={<ChatCircle size={16} />}
                            aria-label="打开话题"
                            data-topic-trigger={message.id}
                            onClick={() => {
                              opener.current = message.id;
                              setThread(message);
                            }}
                          />
                        </Tooltip>
                        <Tooltip title="回应">
                          <Button
                            type="text"
                            size="small"
                            icon={<Smiley size={16} />}
                            aria-label="回应"
                            onClick={() => setReaction(reaction === message.id ? null : message.id)}
                          />
                        </Tooltip>
                        <Dropdown
                          trigger={['click']}
                          menu={{
                            items: [
                              { key: 'quote', label: '引用到输入框' },
                              { key: 'direct', label: '转交给伙伴' },
                            ],
                            onClick: ({ key }) =>
                              key === 'quote'
                                ? setDraft(`引用：${message.text}\n\n`)
                                : navigate('direct'),
                          }}
                        >
                          <Button
                            type="text"
                            size="small"
                            icon={<DotsThree size={18} />}
                            aria-label="更多消息操作"
                          />
                        </Dropdown>
                      </div>
                      {reaction === message.id ? (
                        <Button size="small" onClick={() => setReaction(null)}>
                          已赞同 · 1
                        </Button>
                      ) : null}
                    </article>
                  ))}
              </div>
            )}
          </div>
          <div className={styles.composerWrap ?? ''}>
            {screen === 'direct' ? (
              <Checkbox
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              >
                我已检查转交内容，允许本次私聊
              </Checkbox>
            ) : null}
            <div className={styles.composer ?? ''}>
              <Input.TextArea
                aria-label="消息内容"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={screen === 'group' ? '发送消息，使用 @ 指定伙伴' : '输入消息'}
                autoSize={{ minRows: 2, maxRows: 5 }}
                disabled={disabled}
              />
              <div className={styles.composerToolbar ?? ''}>
                <Space size={4}>
                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: [{ key: 'quote', label: '插入交付清单样例' }],
                      onClick: () => setDraft('请核对这份交付清单。'),
                    }}
                  >
                    <Button type="text" icon={<Plus size={18} />} aria-label="添加内容" />
                  </Dropdown>
                  <Select
                    aria-label="模型"
                    defaultValue="local"
                    variant="borderless"
                    options={[{ value: 'local', label: '工作区默认模型' }]}
                  />
                </Space>
                <Button
                  type="primary"
                  shape="circle"
                  aria-label={screen === 'direct' ? '确认转交' : '发送消息'}
                  icon={<ArrowUp size={18} />}
                  disabled={disabled || !draft.trim() || (screen === 'direct' && !confirmed)}
                  onClick={send}
                />
              </div>
            </div>
            <div className={styles.composerHint ?? ''} role="status">
              {notice || '记录仅保存在本机'}
            </div>
          </div>
        </section>
        {thread === null ? null : (
          <aside
            className={styles.thread ?? ''}
            aria-label="话题"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                closeThread();
              }
            }}
          >
            <header>
              <h2>话题</h2>
              <Button
                type="text"
                icon={<X size={18} />}
                aria-label="关闭话题"
                onClick={closeThread}
              />
            </header>
            <div className={styles.threadBody ?? ''}>
              <strong>{thread.author}</strong>
              <p>{thread.text}</p>
              <p className={styles.muted ?? ''}>还没有回复，在下方继续这个话题。</p>
            </div>
            <Input.TextArea
              autoFocus
              aria-label="话题回复"
              placeholder="回复这个话题"
              autoSize={{ minRows: 3, maxRows: 5 }}
            />
            <Button onClick={() => setNotice('话题回复仅用于当前预览。')}>保存回复</Button>
          </aside>
        )}
      </div>
    </div>
  );
}

function initialMessages(screen: ChatScreen): ChatMessage[] {
  if (screen === 'main') {
    return MAIN_MESSAGES;
  }
  if (screen === 'direct') {
    return GROUP_MESSAGES.filter((message) => message.role === 'assistant');
  }
  return GROUP_MESSAGES;
}
