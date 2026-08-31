import { Button, Spin, Tooltip } from 'antd';
import {
  Ban,
  ClipboardList,
  FilePlus2,
  MessageCircleQuestion,
  RefreshCw,
  SlidersHorizontal,
  WandSparkles,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

import {
  type CollaborationParticipantRow,
  type InterventionIntent,
} from './collaboration-commands.js';
import {
  MessageEditor as ComposerEditor,
  type MessageEditorHandle as ComposerEditorHandle,
} from './MessageEditor.js';
import { ComposerSendButton } from './ComposerSendButton.js';
import { PluginMarkdown as MarkdownBody } from './PluginServices.js';
import type { CollaborationPort } from './use-collaboration.js';
import { timeTextOf } from './moment-text.js';
import styles from './collaboration-panel.module.css';

export function CollaborationLauncher(props: {
  readonly count: number;
  readonly launcherRef: RefObject<HTMLButtonElement | null>;
  onOpen(): void;
}) {
  if (props.count <= 0) {
    return null;
  }
  return (
    <Button
      ref={props.launcherRef}
      className={styles.launcher ?? ''}
      icon={<WandSparkles />}
      aria-label={`打开运行干预：${props.count} 位可干预`}
      onClick={props.onOpen}
    >
      <span className={styles.launcherLabel}>运行干预</span>
      <span className={styles.launcherCount}>{props.count}</span>
    </Button>
  );
}

export function CollaborationPanel(props: {
  readonly port: CollaborationPort;
  readonly today: number;
  onClose(): void;
}) {
  const active = props.port.participants.filter((item) => item.status === 'active');
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  const threadRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const [selectedId, setSelectedId] = useState<string>();
  const [draft, setDraft] = useState('');
  const [intent, setIntent] = useState<InterventionIntent>('adjust');
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const mentionQuery = mentionQueryOf(draft);
  const mentionCandidates = useMemo(
    () =>
      active.filter((item) => {
        if (mentionQuery === undefined) {
          return false;
        }
        const search = mentionQuery.toLocaleLowerCase();
        return participantSearchText(item).toLocaleLowerCase().includes(search);
      }),
    [active, mentionQuery],
  );
  const selected = useMemo(
    () =>
      props.port.participants.find((item) => item.participant.sessionId === selectedId) ??
      active[0] ??
      props.port.participants[0],
    [active, props.port.participants, selectedId],
  );
  useEffect(() => {
    if (selected !== undefined && selected.participant.sessionId !== selectedId) {
      setSelectedId(selected.participant.sessionId);
    }
  }, [selected, selectedId]);
  const messages = props.port.messages.filter(
    (message) =>
      selected === undefined ||
      message.from.sessionId === selected.participant.sessionId ||
      message.to.some((target) => target.sessionId === selected.participant.sessionId),
  );
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  useLayoutEffect(() => {
    if (threadRef.current !== null) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [messages.length, selected?.participant.sessionId]);
  const send = async () => {
    if (sendingRef.current || selected === undefined || draft.trim() === '') {
      return;
    }
    sendingRef.current = true;
    setSending(true);
    try {
      try {
        await props.port.send(selected.participant.sessionId, intent, draft.trim());
        setDraft('');
      } catch {
        // useCollaboration 已把宿主返回的原因写进可见错误区，草稿留给用户重试。
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };
  return (
    <aside className={styles.panel} aria-label="Agent 运行干预">
      <header className={styles.header}>
        <div>
          <h2>运行干预</h2>
          <p>{active.length} 位可干预，指令将在安全边界进入后续执行</p>
        </div>
        <div className={styles.headerActions}>
          <Button
            type="text"
            aria-label="刷新干预状态"
            icon={<RefreshCw />}
            loading={props.port.loading}
            onClick={() => void props.port.refresh()}
          />
          <Button type="text" aria-label="关闭运行干预" icon={<X />} onClick={props.onClose} />
        </div>
      </header>
      <nav className={styles.participants} aria-label="选择 Agent">
        {props.port.participants.map((item) => (
          <ParticipantButton
            key={item.participant.sessionId}
            item={item}
            selected={item.participant.sessionId === selected?.participant.sessionId}
            onSelect={() => setSelectedId(item.participant.sessionId)}
          />
        ))}
      </nav>
      <div ref={threadRef} className={styles.thread} aria-live="polite">
        {props.port.loading && messages.length === 0 ? <Spin /> : null}
        {!props.port.loading && selected === undefined ? (
          <p className={styles.empty}>
            当前没有可联系的 Agent。新建子任务或启动专家团后会显示在这里。
          </p>
        ) : null}
        {!props.port.loading && selected !== undefined && messages.length === 0 ? (
          <p className={styles.empty}>
            还没有干预记录。选择一个意图，只在需要纠偏、补充约束或了解阶段结果时使用。
          </p>
        ) : null}
        {messages.map((message) => {
          const outgoing = message.from.kind === 'user';
          const sender = props.port.participants.find(
            (item) => item.participant.sessionId === message.from.sessionId,
          );
          const senderName = outgoing ? '你' : (participantName(sender) ?? message.from.id);
          const body =
            selected === undefined ? message.body : visibleMessageBody(message.body, selected);
          return (
            <article key={message.id} className={styles.message} data-outgoing={String(outgoing)}>
              <div className={styles.bubble}>
                {message.intent === undefined ? null : (
                  <span className={styles.intentTag}>{intentLabel(message.intent)}</span>
                )}
                {outgoing ? (
                  <span>{body}</span>
                ) : (
                  <div
                    className={styles.markdown}
                    data-collaboration-markdown="true"
                    data-md="true"
                    data-selectable
                  >
                    <MarkdownBody text={body} live={false} />
                  </div>
                )}
              </div>
              <div className={styles.messageMeta}>
                {senderName} · {timeTextOf(message.createdAt, props.today)}
                {' · '}
                {messageStatusText(message, selected, messages)}
              </div>
            </article>
          );
        })}
      </div>
      {props.port.error === undefined ? null : <p className={styles.error}>{props.port.error}</p>}
      <footer className={styles.composer}>
        <div className={styles.intentPicker} role="group" aria-label="选择干预类型">
          {INTERVENTION_OPTIONS.map((option) => {
            const Icon = option.Icon;
            return (
              <Button
                key={option.value}
                type="text"
                className={styles.intentOption ?? ''}
                data-selected={String(intent === option.value)}
                aria-pressed={intent === option.value}
                aria-label={option.label}
                onClick={() => setIntent(option.value)}
              >
                <Icon aria-hidden="true" />
                <span>{option.label}</span>
              </Button>
            );
          })}
        </div>
        {mentionQuery === undefined ? null : (
          <div className={styles.mentions} role="listbox" aria-label="可联系的 Agent">
            {mentionCandidates.length === 0 ? (
              <span className={styles.noMention}>没有匹配的 Agent</span>
            ) : (
              mentionCandidates.map((item) => (
                <Button
                  key={item.participant.sessionId}
                  type="text"
                  role="option"
                  aria-label={`选择${participantName(item)}`}
                  aria-selected={item.participant.sessionId === selected?.participant.sessionId}
                  className={styles.mention ?? ''}
                  onClick={() => chooseMention(item)}
                >
                  <strong>{participantName(item)}</strong>
                  <span>{participantKindText(item)}</span>
                </Button>
              ))
            )}
          </div>
        )}
        <div className={styles.composerSurface}>
          <div className={styles.editor} data-disabled={String(selected?.status === 'ended')}>
            <ComposerEditor
              ref={editorRef}
              text={draft}
              ariaLabel="输入干预指令"
              editable={selected !== undefined && selected.status !== 'ended' && !sending}
              placeholder={interventionPlaceholder(intent)}
              sendShortcut="enter"
              onReady={() => {
                if (selected?.status === 'active') {
                  editorRef.current?.focus();
                }
              }}
              submitOnEnter={mentionCandidates.length === 0}
              onChange={setDraft}
              onSubmit={() => void send()}
              onKey={(event) => {
                if (event.key !== 'Enter' || mentionCandidates[0] === undefined) {
                  return false;
                }
                event.preventDefault();
                chooseMention(mentionCandidates[0]);
                return true;
              }}
            />
          </div>
          <div className={styles.composerToolbar}>
            <ComposerSendButton
              busy={false}
              ariaLabel="发送干预"
              sendShortcut="enter"
              disabled={
                sending ||
                selected === undefined ||
                selected.status === 'ended' ||
                draft.trim() === ''
              }
              onStop={() => undefined}
              onSend={() => void send()}
            />
          </div>
        </div>
      </footer>
    </aside>
  );

  function chooseMention(item: CollaborationParticipantRow): void {
    setSelectedId(item.participant.sessionId);
    const next = draft.replace(/@[^\s@]*$/, `@${participantName(item)} `);
    setDraft(next);
    editorRef.current?.setText(next);
  }
}

const INTERVENTION_OPTIONS: readonly {
  readonly value: InterventionIntent;
  readonly label: string;
  readonly Icon: typeof SlidersHorizontal;
}[] = [
  { value: 'adjust', label: '调整任务', Icon: SlidersHorizontal },
  { value: 'context', label: '补充资料', Icon: FilePlus2 },
  { value: 'progress', label: '阶段报告', Icon: ClipboardList },
  { value: 'explain', label: '请求解释', Icon: MessageCircleQuestion },
  { value: 'redirect', label: '停止当前方向', Icon: Ban },
];

function intentLabel(intent: NonNullable<CollaborationPort['messages'][number]['intent']>): string {
  if (intent === 'coordinate') {
    return '协作指令';
  }
  return INTERVENTION_OPTIONS.find((option) => option.value === intent)?.label ?? '运行干预';
}

function interventionPlaceholder(intent: InterventionIntent): string {
  const placeholders: Readonly<Record<InterventionIntent, string>> = {
    adjust: '说明要改变的目标、范围或交付要求',
    context: '补充新资料、数据口径、来源或排除条件',
    progress: '说明想了解的阶段、结果或当前阻塞',
    explain: '指定需要解释的结论、证据或决策',
    redirect: '说明要立即停止的方向，以及是否需要改走其他路径',
  };
  return placeholders[intent];
}

function ParticipantButton(props: {
  readonly item: CollaborationParticipantRow;
  readonly selected: boolean;
  onSelect(): void;
}) {
  const name = participantName(props.item);
  const label = participantKindText(props.item);
  const status = props.item.status === 'active' ? '可联系' : '已结束';
  return (
    <Tooltip title={`${label} · ${status}`} mouseEnterDelay={0.25}>
      <Button
        type="text"
        className={styles.participant ?? ''}
        data-selected={String(props.selected)}
        aria-pressed={props.selected}
        aria-label={`${name}，${status}`}
        onClick={props.onSelect}
      >
        <span className={styles.presence} data-active={String(props.item.status === 'active')} />
        <span className={styles.participantText}>
          <strong>{name}</strong>
        </span>
      </Button>
    </Tooltip>
  );
}

function participantName(item: CollaborationParticipantRow): string;
function participantName(item: CollaborationParticipantRow | undefined): string | undefined;
function participantName(item: CollaborationParticipantRow | undefined): string | undefined {
  if (item === undefined) {
    return undefined;
  }
  return item.participant.displayName ?? item.participant.expert ?? item.participant.id;
}

function participantKindText(item: CollaborationParticipantRow): string {
  return item.participant.kind === 'member' ? '团队成员' : '子 Agent';
}

function participantSearchText(item: CollaborationParticipantRow): string {
  return [item.participant.displayName, item.participant.expert, item.participant.id]
    .filter((value): value is string => value !== undefined)
    .join(' ');
}

function mentionQueryOf(value: string): string | undefined {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(value);
  return match?.[1];
}

function visibleMessageBody(body: string, participant: CollaborationParticipantRow): string {
  const idMention = `@${participant.participant.id}`;
  return body.replaceAll(idMention, `@${participantName(participant)}`);
}

function messageStatusText(
  message: CollaborationPort['messages'][number],
  selected: CollaborationParticipantRow | undefined,
  messages: CollaborationPort['messages'],
): string {
  if (message.status === 'queued') {
    return '已排队，尚未读取';
  }
  if (message.status === 'failed') {
    return '投递失败';
  }
  if (message.status === 'consumed') {
    return '已读取，将在安全轮次处理';
  }
  if (message.status === 'replied') {
    return '已回复';
  }
  if (message.status === 'completed-without-reply') {
    return 'Agent 已结束，未回复';
  }
  if (message.from.kind !== 'user' || selected === undefined) {
    return '已送达';
  }
  const replied = messages.some((candidate) => candidate.replyTo === message.id);
  if (replied) {
    return '已回复';
  }
  return selected.status === 'ended' ? '对方已结束，未回复' : '已送达，等待回复';
}
