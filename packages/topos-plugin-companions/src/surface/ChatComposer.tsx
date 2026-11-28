import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Button, Input, Space } from 'antd';
import { ArrowUp, X } from '@topos/ui/shared/ui/icons.js';
import type { Companion, Conversation, Message, Turn } from '../types.js';
import type { CompanionPort } from './port.js';
import { ChatModelStatus } from './ChatModelStatus.js';
import styles from './surface.module.css';
interface Props {
  port: CompanionPort;
  conversation: Conversation;
  companions: Companion[];
  turn: Turn | undefined;
  busy: boolean;
  draft: string;
  setDraft: (value: string) => void;
  quote: Message | undefined;
  setQuote: (value: Message | undefined) => void;
  responders: string[];
  setResponders: (value: string[]) => void;
  sending: boolean;
  notice: string;
  setNotice: (value: string) => void;
  confirmed: boolean;
  setConfirmed: (value: boolean) => void;
  autoFocus: boolean;
  action: (method: string) => Promise<void>;
  send: () => Promise<void>;
}
export function ChatComposer(props: Props) {
  const {
    port,
    conversation,
    turn,
    busy,
    draft,
    setDraft,
    quote,
    setQuote,
    sending,
    notice,
    action,
    send,
  } = props;
  const inactive = props.responders.some((id) => {
    const one = props.companions.find((item) => item.id === id);
    return one === undefined || one.status !== 'active';
  });
  if (conversation.kind === 'direct' || conversation.kind === 'group') {
    return (
      <p role="status" className={styles.notice ?? ''}>
        此对话已停止接收新消息，历史记录仍可查看。
      </p>
    );
  }
  const disabled = sending || inactive || busy || !draft.trim() || props.responders.length === 0;
  return (
    <div className={styles.composerWrap ?? ''}>
      {notice ? (
        <div className={styles.notice ?? ''} role="alert">
          {notice}
        </div>
      ) : null}
      {inactive ? <p role="status">当前伙伴不可用，请在伙伴设置中检查其状态。</p> : null}
      {busy ? (
        <div className={styles.notice ?? ''} role="status">
          <span>{turnMessage(turn?.status)}</span>
          <Space>
            <Button onClick={() => void action('conversations.stop')}>停止</Button>
            {turn?.status === 'needs-input' && turn.steps[turn.next] ? (
              <Button
                onClick={() =>
                  void port
                    .openSession(turn.steps[turn.next]!.sessionId)
                    .catch(() => props.setNotice('执行记录无法打开，请重试。'))
                }
              >
                处理请求
              </Button>
            ) : null}
            {turn?.status === 'needs-attention' ? (
              <Button onClick={() => void action('conversations.recover')}>恢复</Button>
            ) : null}
          </Space>
        </div>
      ) : null}
      {turn?.status === 'failed' || turn?.status === 'no-output' ? (
        <p role="status">
          {turn.problem === 'RESOURCE_ISOLATION_UNAVAILABLE'
            ? '无法确认独立记忆范围，请重新打开对话后重试。'
            : '本轮未产生可用回复，请检查模型与伙伴配置后重新发送。'}
        </p>
      ) : null}
      {quote ? (
        <div className={styles.quote ?? ''}>
          引用：{quote.text.slice(0, 120)}
          <Button
            type="text"
            aria-label="取消引用"
            icon={<X size={16} />}
            onClick={() => setQuote(undefined)}
          />
        </div>
      ) : null}
      <div data-wallpaper-surface className={styles.composer ?? ''}>
        <Input.TextArea
          autoFocus={props.autoFocus}
          aria-label="消息内容"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          autoSize={{ minRows: 2, maxRows: 6 }}
          placeholder="输入消息"
          disabled={sending}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              !disabled
            ) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div className={styles.composerToolbar ?? ''}>
          <span>仅本机保存</span>
          <WaitButton
            type="primary"
            shape="circle"
            aria-label="发送消息"
            icon={<ArrowUp size={18} />}
            waiting={sending}
            disabled={disabled}
            onClick={() => void send()}
          />
        </div>
      </div>
      <ChatModelStatus
        port={port}
        companion={props.companions.find((one) => one.id === conversation.participantIds[0])}
        turn={turn}
      />
    </div>
  );
}
function turnMessage(status: string | undefined) {
  if (status === 'needs-attention') {
    return '执行需要处理，请确认后恢复。';
  }
  if (status === 'needs-input') {
    return '当前需要授权或补充信息，请处理请求。';
  }
  return '正在处理消息。';
}
