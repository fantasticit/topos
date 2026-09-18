import { FileText, Folder } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MentionTextArea, type Mention, type MentionTextAreaHandle } from '@topos/ui/composer.js';
import { AgentAvatar } from '@topos/ui/agent.js';
import { ComposerSendButton } from '@topos/ui/composer-send-button.js';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  submitsComposerOnEnter,
  type ComposerSendShortcut,
} from '@topos/ui/composer-shortcut.js';
import type { LocalAgentProvider } from '../agent-profile.js';

import { AgentProductIcon } from './AgentProductIcon.js';
import styles from './collaboration-pane.module.css';

export interface CollaborationReferenceFile {
  readonly id: string;
  readonly name: string;
  readonly origin: 'workspace' | 'session';
}

export interface CollaborationReferenceFilesHint {
  readonly status: 'loading' | 'ready' | 'failed';
  readonly truncated: boolean;
  readonly unreferenceable: number;
}

export interface CollaborationAgentIdentity {
  readonly id: string;
  readonly displayName: string;
  readonly provider?: LocalAgentProvider | undefined;
}

interface ReferenceChoice {
  readonly id: string;
  readonly label: string;
  readonly kind: 'agent' | 'file';
  readonly origin: 'agent' | 'workspace' | 'session';
  readonly provider?: LocalAgentProvider | undefined;
}

function mentionNeedle(text: string): string | undefined {
  return /(?:^|\s)@([^@\s{}]*)$/u.exec(text)?.[1];
}

function matchingChoices(
  members: readonly CollaborationAgentIdentity[],
  files: readonly CollaborationReferenceFile[],
  needle: string,
): readonly ReferenceChoice[] {
  const choices: ReferenceChoice[] = [
    ...members.map((member) => ({
      id: member.id,
      label: member.displayName,
      kind: 'agent' as const,
      origin: 'agent' as const,
      ...(member.provider === undefined ? {} : { provider: member.provider }),
    })),
    ...files.map((file) => ({
      id: file.id,
      label: file.name,
      kind: 'file' as const,
      origin: file.origin,
    })),
  ];
  const query = needle.trim().toLocaleLowerCase();
  if (query === '') {
    return choices;
  }
  return choices.filter((choice) =>
    `${choice.label} ${choice.id}`.toLocaleLowerCase().includes(query),
  );
}

function mentionOf(choice: ReferenceChoice): Mention {
  return choice.kind === 'agent'
    ? { kind: 'expert', id: choice.id, label: choice.label }
    : { kind: 'file', id: choice.id, label: choice.label };
}

function stepActive(current: number, length: number, step: number): number {
  if (length === 0) {
    return 0;
  }
  return (current + step + length) % length;
}

const SECTION_LABELS: Readonly<Record<ReferenceChoice['origin'], string>> = {
  agent: '当前小队 Agent',
  workspace: '工作区文件',
  session: '本会话产物',
};

function ReferencePicker(props: {
  readonly choices: readonly ReferenceChoice[];
  readonly filesHint?: CollaborationReferenceFilesHint | undefined;
  readonly active: number;
  readonly onActive: (index: number) => void;
  readonly onPick: (choice: ReferenceChoice) => void;
}) {
  return (
    <div className={styles.referencePicker} role="listbox" aria-label="引用 Agent 或文件">
      {props.filesHint?.status === 'loading' ? (
        <div className={styles.referenceNotice} data-reference-notice="loading">
          正在读取工作区中的文件……
        </div>
      ) : null}
      {props.filesHint?.status === 'failed' ? (
        <div className={styles.referenceNotice} data-reference-notice="failed">
          无法读取工作区中的文件，请稍后重试。
        </div>
      ) : null}
      {props.filesHint?.truncated === true ? (
        <div className={styles.referenceNotice} data-reference-notice="truncated">
          工作区文件较多，此处仅显示最近修改的部分文件。
        </div>
      ) : null}
      {(props.filesHint?.unreferenceable ?? 0) > 0 ? (
        <div className={styles.referenceNotice} data-reference-notice="unreferenceable">
          部分文件名称含有不支持的字符，请重命名后再引用。
        </div>
      ) : null}
      {(['agent', 'workspace', 'session'] as const).map((origin) => {
        const rows = props.choices
          .map((choice, index) => ({ choice, index }))
          .filter((row) => row.choice.origin === origin);
        if (rows.length === 0) {
          return null;
        }
        return (
          <div className={styles.referenceSection} key={origin}>
            <span>{SECTION_LABELS[origin]}</span>
            {rows.map(({ choice, index }) => (
              <button
                type="button"
                role="option"
                aria-selected={index === props.active}
                data-active={String(index === props.active)}
                data-reference-kind={choice.kind}
                data-reference-id={choice.id}
                key={`${choice.kind}-${choice.id}`}
                onMouseEnter={() => props.onActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => props.onPick(choice)}
              >
                {choice.kind === 'agent' ? (
                  <span className={styles.referenceAvatar}>
                    <AgentAvatar
                      agent={choice.id}
                      icon="bot"
                      fill
                      fallback={
                        choice.provider === undefined ? undefined : (
                          <AgentProductIcon provider={choice.provider} />
                        )
                      }
                    />
                  </span>
                ) : (
                  <FileText size={15} />
                )}
                <strong
                  {...(choice.kind === 'agent' ? { 'data-agent-display-name': choice.label } : {})}
                >
                  {choice.label}
                </strong>
                <small>{choice.id}</small>
              </button>
            ))}
          </div>
        );
      })}
      {props.choices.length === 0 ? (
        <div className={styles.referenceEmpty}>没有匹配的 Agent 或文件</div>
      ) : null}
    </div>
  );
}

export function CollaborationComposer(props: {
  readonly members: readonly CollaborationAgentIdentity[];
  readonly files: readonly CollaborationReferenceFile[];
  readonly filesHint?: CollaborationReferenceFilesHint | undefined;
  readonly workspaceName: string;
  readonly sendShortcut?: ComposerSendShortcut | undefined;
  readonly disabled: boolean;
  readonly onOpenFiles?: (() => void) | undefined;
  readonly onSubmit: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const editorRef = useRef<MentionTextAreaHandle>(null);
  const needle = mentionNeedle(text);
  const listing = needle !== undefined && !dismissed;
  const choices = useMemo(
    () => matchingChoices(props.members, props.files, needle ?? ''),
    [needle, props.files, props.members],
  );
  const wasListing = useRef(false);
  useEffect(() => {
    if (listing && !wasListing.current) {
      props.onOpenFiles?.();
    }
    wasListing.current = listing;
  }, [listing, props.onOpenFiles]);
  useEffect(() => setActive(0), [needle]);

  const pick = (choice: ReferenceChoice) => {
    editorRef.current?.insertMention(mentionOf(choice));
    setDismissed(false);
  };
  const submit = () => {
    const prompt = text.trim();
    if (prompt === '' || props.disabled) {
      return;
    }
    props.onSubmit(prompt);
    editorRef.current?.clear();
    setText('');
  };
  const handleKey = (event: KeyboardEvent): boolean => {
    if (listing && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      setActive((current) =>
        stepActive(current, choices.length, event.key === 'ArrowDown' ? 1 : -1),
      );
      return true;
    }
    if (listing && event.key === 'Escape') {
      event.preventDefault();
      setDismissed(true);
      return true;
    }
    if (listing && event.key === 'Enter' && !event.shiftKey) {
      const choice = choices[active];
      if (choice === undefined) {
        return false;
      }
      event.preventDefault();
      pick(choice);
      return true;
    }
    if (
      event.key === 'Enter' &&
      submitsComposerOnEnter(props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT, {
        ctrlKey: event.ctrlKey,
        isComposing: event.isComposing,
        keyCode: event.keyCode,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
      })
    ) {
      event.preventDefault();
      submit();
      return true;
    }
    return false;
  };

  return (
    <form
      className={styles.composer}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {listing ? (
        <ReferencePicker
          choices={choices}
          filesHint={props.filesHint}
          active={active}
          onActive={setActive}
          onPick={pick}
        />
      ) : null}
      <MentionTextArea
        ref={editorRef}
        hook="data-collaboration-composer"
        label="协作任务"
        text={text}
        placeholder="描述目标；@ 引用 Agent 或文件"
        onChange={(next) => {
          setText(next);
          setDismissed(false);
        }}
        onKey={handleKey}
      />
      <div className={styles.sendRow}>
        <span>
          <Folder size={13} />
          发送后进入 {props.workspaceName} 的任务记录
        </span>
        <ComposerSendButton
          busy={false}
          ariaLabel="发起协作"
          sendShortcut={props.sendShortcut}
          disabled={text.trim() === '' || props.disabled}
          onStop={() => undefined}
          onSend={submit}
        />
      </div>
    </form>
  );
}
