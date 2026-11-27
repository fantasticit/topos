import { ChatComposer } from './ChatComposer.js';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Empty, Spin } from 'antd';
import { X } from '@phosphor-icons/react';
import type { Companion, Conversation, Message } from '../types.js';
import type { CompanionPort, ConversationPage } from './port.js';
import { TransferDialog } from './TransferDialog.js';
import { Messages } from './Messages.js';
import styles from './surface.module.css';

const BUSY = ['queued', 'running', 'needs-input', 'needs-attention', 'stopping'];
export function ConversationView(props: {
  port: CompanionPort;
  conversation: Conversation;
  companions: Companion[];
  root?: Message;
  onOpen?: ((conversation: Conversation) => void) | undefined;
  onClose?: () => void;
}) {
  const { port, conversation, companions } = props;
  const [page, setPage] = useState<ConversationPage>();
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState('');
  const [quote, setQuote] = useState<Message>();
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [responders, setResponders] = useState(
    conversation.kind === 'direct'
      ? conversation.participantIds.slice(-1)
      : conversation.participantIds,
  );
  const [transfer, setTransfer] = useState<Message>();
  const [thread, setThread] = useState<Conversation>();
  const [root, setRoot] = useState<Message>();
  const scroll = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const opener = useRef<string | undefined>(undefined);
  const alive = useRef(true);
  const latest = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const refresh = useCallback(async () => {
    const request = ++latest.current;
    try {
      const result = await port.conversation(conversation.id);
      if (alive.current && request === latest.current) {
        setPage((old) => ({
          ...result,
          hasMore:
            old && (old.messages[0]?.sequence ?? Infinity) < (result.messages[0]?.sequence ?? 0)
              ? old.hasMore
              : result.hasMore,
          messages: [
            ...(old?.messages.filter((one) => one.sequence < (result.messages[0]?.sequence ?? 0)) ??
              []),
            ...result.messages,
          ],
        }));
        setFailed(false);
      }
    } catch {
      if (alive.current && request === latest.current) {
        setFailed(true);
      }
    }
  }, [port, conversation.id]);
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await refresh();
      if (current) {
        timer = setTimeout(() => void tick(), 2000);
      }
    };
    void tick();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [refresh]);
  const markRead = () => {
    const box = scroll.current;
    if (box && box.clientHeight > 0 && !document.hidden && page && atEnd.current) {
      void port
        .read('conversations.read', {
          id: conversation.id,
          sequence: page.sequence,
          visible: true,
          atEnd: true,
        })
        .catch(() => undefined);
    }
  };
  useLayoutEffect(() => {
    if (atEnd.current && scroll.current) {
      scroll.current.scrollTop = scroll.current.scrollHeight;
      markRead();
    }
  }, [page?.sequence]);
  useLayoutEffect(() => {
    if (!thread && opener.current) {
      const button = Array.from(
        scroll.current?.querySelectorAll<HTMLElement>('[data-topic-trigger]') ?? [],
      ).find((one) => one.dataset.topicTrigger === opener.current);
      button?.focus();
      opener.current = undefined;
    }
  }, [thread]);
  const send = async () => {
    if (!draft.trim() || sending) {
      return;
    }
    setSending(true);
    setNotice('');
    try {
      await port.write(conversation.kind === 'direct' ? 'handoff.accept' : 'conversations.send', {
        ...(conversation.kind === 'direct' ? { companionId: responders[0] } : {}),
        conversationId: conversation.id,
        text: draft.trim(),
        responders,
        ...(quote ? { quoteId: quote.id } : {}),
        ...(conversation.kind === 'direct' ? { confirmTransfer: confirmed } : {}),
      });
      if (alive.current) {
        setDraft('');
        setQuote(undefined);
        setConfirmed(false);
        atEnd.current = true;
        await refresh();
      }
    } catch {
      if (alive.current) {
        setNotice('发送未完成，输入已保留。请检查模型与伙伴状态；重试会沿用本次请求。');
      }
    } finally {
      if (alive.current) {
        setSending(false);
      }
    }
  };
  const action = async (method: string) => {
    try {
      await port.read(method, { id: conversation.id });
      await refresh();
    } catch {
      setNotice('操作未完成，请重试或重新打开对话。');
    }
  };
  const openThread = async (message: Message) => {
    try {
      const result = await port.write<Conversation>('conversations.ensure-thread', {
        conversationId: conversation.id,
        rootMessageId: message.id,
      });
      opener.current = message.id;
      setRoot(message);
      setThread(result);
    } catch {
      setNotice('话题无法打开，请重试。');
    }
  };
  const more = async () => {
    try {
      const previous = await port.conversation(conversation.id, page?.messages[0]?.sequence);
      setPage((old) =>
        old
          ? {
              ...old,
              hasMore: previous.hasMore,
              messages: Array.from(
                new Map(
                  [...previous.messages, ...old.messages].map((one) => [one.id, one]),
                ).values(),
              ).sort((a, b) => a.sequence - b.sequence),
            }
          : previous,
      );
      atEnd.current = false;
    } catch {
      setNotice('较早记录暂时无法读取，请重试。');
    }
  };
  const turn = page?.turns.at(-1);
  const busy = turn !== undefined && BUSY.includes(turn.status);
  return (
    <div className={styles.chatColumns ?? ''}>
      <section className={styles.chat ?? ''} data-thread-open={Boolean(thread)}>
        {props.onClose ? (
          <header className={styles.threadHeader ?? ''}>
            <h2>话题</h2>
            <Button
              type="text"
              aria-label="关闭话题"
              icon={<X size={18} />}
              onClick={props.onClose}
            />
          </header>
        ) : null}
        <div
          className={styles.transcript ?? ''}
          ref={scroll}
          onScroll={() => {
            const box = scroll.current;
            if (box) {
              atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
              markRead();
            }
          }}
        >
          {props.root ? <blockquote>{props.root.text}</blockquote> : null}
          {failed ? (
            <div className={styles.notice ?? ''} role="alert">
              对话暂时无法读取。
              <Button size="small" onClick={() => void refresh()}>
                重试
              </Button>
            </div>
          ) : null}
          {page === undefined && !failed ? <Spin className={styles.loading ?? ''} /> : null}
          {page?.hasMore ? <Button onClick={() => void more()}>加载较早消息</Button> : null}
          {page?.messages.length === 0 ? <Empty description="开始这段对话" /> : null}
          {page ? (
            <Messages
              viewerId={page.viewerId}
              messages={page.messages.filter((one) => one.id !== root?.id || !thread)}
              companions={companions}
              reactions={page.reactions}
              onQuote={setQuote}
              onTransfer={setTransfer}
              onThread={
                conversation.kind === 'thread' ? undefined : (message) => void openThread(message)
              }
              onReact={(message, active) => {
                void port
                  .read('conversations.react', {
                    id: conversation.id,
                    messageId: message.id,
                    reaction: 'agree',
                    active,
                  })
                  .then(refresh, () => setNotice('回应未保存，请重试。'));
              }}
            />
          ) : null}
        </div>
        <ChatComposer
          {...{
            port,
            conversation,
            companions,
            turn,
            busy,
            draft,
            setDraft,
            quote,
            setQuote,
            responders,
            setResponders,
            sending,
            notice,
            setNotice,
            confirmed,
            setConfirmed,
            action,
            send,
          }}
          autoFocus={Boolean(props.onClose)}
        />
      </section>
      {transfer ? (
        <TransferDialog
          port={port}
          source={transfer}
          companions={companions}
          onClose={() => setTransfer(undefined)}
          onOpen={(chat) => {
            props.onOpen?.(chat);
          }}
        />
      ) : null}
      {thread ? (
        <aside className={styles.thread ?? ''}>
          <ConversationView
            key={thread.id}
            port={port}
            conversation={thread}
            companions={companions}
            onOpen={props.onOpen}
            {...(root ? { root } : {})}
            onClose={() => setThread(undefined)}
          />
        </aside>
      ) : null}
    </div>
  );
}
