import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Button, Checkbox, Input, Select, Space } from 'antd';
import { ArrowUp, X } from '@phosphor-icons/react';
import type { Companion, Conversation, Message, Turn } from '../types.js';
import type { CompanionPort } from './port.js';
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
  } = props;
  const options = conversation.participantIds.map((id) => ({
    value: id,
    label: companions.find((one) => one.id === id)?.name ?? '已不可用的伙伴',
  }));
  const inactive = responders.some((id) => {
    const one = companions.find((item) => item.id === id);
    return !one || ['paused', 'pausing', 'archived', 'deleted'].includes(one.status);
  });
  return (
    <div className={styles.composerWrap ?? ''}>
      {notice ? (
        <div className={styles.notice ?? ''} role="alert">
          {notice}
        </div>
      ) : null}
      {inactive ? (
        <div className={styles.notice} role="status">
          参与伙伴已暂停、归档或不可用。请先处理其状态，或取消选择该回应伙伴。
        </div>
      ) : null}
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
                    .catch(() => setNotice('任务暂时无法打开。'))
                }
              >
                打开任务
              </Button>
            ) : null}
            {turn?.status === 'needs-attention' ? (
              <Button onClick={() => void action('conversations.recover')}>恢复</Button>
            ) : null}
          </Space>
        </div>
      ) : null}
      {turn?.status === 'failed' || turn?.status === 'no-output' ? (
        <div className={styles.notice ?? ''} role="status">
          {turn?.problem === 'RESOURCE_ISOLATION_UNAVAILABLE'
            ? '独立记忆尚未接入。请先在插件设置停用记忆能力，已有记录仍可查看。'
            : '本轮未产生可用回复。请检查模型与角色配置后重新发送。'}
        </div>
      ) : null}
      {quote ? (
        <div className={styles.quote ?? ''}>
          引用：{quote.text.slice(0, 120)}
          <Button
            size="small"
            type="text"
            aria-label="取消引用"
            icon={<X />}
            onClick={() => setQuote(undefined)}
          />
        </div>
      ) : null}
      {conversation.kind === 'group' || conversation.kind === 'thread' ? (
        <Select
          aria-label="本轮回应伙伴"
          mode="multiple"
          value={responders}
          onChange={setResponders}
          options={options}
        />
      ) : null}
      {conversation.kind === 'direct' ? (
        <Select
          aria-label="本次接收伙伴"
          value={responders[0] ?? null}
          onChange={(value: string) => setResponders([value])}
          options={options}
        />
      ) : null}
      {conversation.kind === 'direct' ? (
        <Checkbox checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}>
          我已检查转交内容，允许本次私聊
        </Checkbox>
      ) : null}
      <div className={styles.composer ?? ''}>
        <Input.TextArea
          autoFocus={props.autoFocus}
          aria-label="消息内容"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          autoSize={{ minRows: 2, maxRows: 6 }}
          placeholder="输入消息"
          disabled={sending}
        />
        <div className={styles.composerToolbar ?? ''}>
          <span>仅本机保存</span>
          <WaitButton
            type="primary"
            shape="circle"
            aria-label="发送消息"
            icon={<ArrowUp size={18} />}
            waiting={sending}
            disabled={
              sending ||
              inactive ||
              busy ||
              !draft.trim() ||
              responders.length === 0 ||
              (conversation.kind === 'direct' && !confirmed)
            }
            onClick={() => void send()}
          />
        </div>
      </div>
    </div>
  );
}

function turnMessage(status: string | undefined) {
  if (status === 'needs-attention') {
    return '执行需要处理，请确认后恢复。';
  }
  if (status === 'needs-input') {
    return '当前需要处理授权或输入请求，请打开对应任务。';
  }
  return '正在处理本轮消息。';
}
