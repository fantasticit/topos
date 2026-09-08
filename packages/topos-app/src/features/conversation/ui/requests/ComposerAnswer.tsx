import { approvalViolationTarget } from '@/features/conversation/model/requests/approval-presentation.js';
import {
  RequestConfigurationContext,
  type ConfigurationRenderer,
} from '@/features/conversation/ui/requests/RequestConfigurationProvider.js';
import { Button, Input } from 'antd';
import { useContext, useEffect, useRef, useState } from 'react';

import { answerEnterIntent } from '@/features/conversation/model/requests/composer-answer-key.js';
import { ComposerPermissionAnswer } from '@/features/conversation/ui/requests/ComposerPermissionAnswer.js';
import {
  answerPayloadOf,
  type AnswerAction,
  type RequestAnswer,
} from '@/features/conversation/model/requests/pending-request.js';
import { RequestPrompt } from '@/features/conversation/ui/requests/RequestPrompt.js';
import { ComposerChoiceCard } from '@/features/conversation/ui/requests/ComposerChoiceCard.js';
import { insertAnswerLineBreak } from '@/features/conversation/ui/requests/answer-line-break.js';
import styles from '@/features/conversation/ui/requests/composer-answer.module.css';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  type ComposerSendShortcut,
} from '@/features/preferences/model/index.js';
import { desktopOpenerOf, openExternalLink } from '@/platform/desktop/open-link.js';
import { type PendingRequest } from '@/platform/host/contracts/pending-request.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import type { InputRequest } from '@topos/core/protocol';

export function ComposerAnswer(props: {
  pending: PendingRequest;
  sendShortcut?: ComposerSendShortcut;
  onAnswer: (payload: RequestAnswer) => void;
}) {
  const renderConfiguration = useContext(RequestConfigurationContext);
  const sendShortcut = props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.pending.request.type !== 'permission') {
      return;
    }
    const previous = document.activeElement;
    root.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [props.pending.id, props.pending.request.type]);
  const reply = (action: AnswerAction) => {
    const payload = answerPayloadOf(props.pending, action);
    if (payload !== undefined) {
      props.onAnswer(payload);
    }
  };
  return (
    <div
      ref={root}
      tabIndex={props.pending.request.type === 'permission' ? -1 : undefined}
      aria-label={props.pending.request.type === 'permission' ? '权限审批' : undefined}
      className={styles.root}
      data-composer-answer={props.pending.id}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && props.pending.request.type === 'permission') {
          event.preventDefault();
          event.stopPropagation();
          reply({ kind: 'cancel' });
        }
        if (event.key === 'Enter' && props.pending.request.type === 'permission') {
          event.stopPropagation();
          const interactive = (event.target as HTMLElement).closest('button, select, summary');
          if (
            interactive === null ||
            event.metaKey ||
            event.ctrlKey ||
            event.nativeEvent.isComposing
          ) {
            event.preventDefault();
          }
        }
      }}
    >
      {answerBodyOf(props.pending, sendShortcut, reply, renderConfiguration)}
    </div>
  );
}

function answerBodyOf(
  pending: PendingRequest,
  sendShortcut: ComposerSendShortcut,
  onAction: (action: AnswerAction) => void,
  renderConfiguration: ConfigurationRenderer,
) {
  if (pending.request.type === 'input') {
    const configured = renderConfiguration({
      request: pending.request,
      pendingId: pending.id,
      onAction,
    });
    if (configured !== undefined && configured !== null) {
      return configured;
    }
    return (
      <InputAnswer
        request={pending.request}
        pendingId={pending.id}
        sendShortcut={sendShortcut}
        onAction={onAction}
      />
    );
  }
  if (pending.request.type === 'permission') {
    return <PermissionAnswer pending={pending} onAction={onAction} />;
  }
  return <UnavailableAnswer onAction={onAction} />;
}

function UnavailableAnswer(props: { onAction: (action: AnswerAction) => void }) {
  return (
    <div className={styles.actions}>
      <Button
        htmlType="button"
        data-answer-unavailable
        onClick={() => {
          props.onAction({ kind: 'unavailable' });
        }}
      >
        无法应答
      </Button>
    </div>
  );
}

function PermissionAnswer(props: {
  pending: PendingRequest;
  onAction: (action: AnswerAction) => void;
}) {
  if (
    props.pending.request.type === 'permission' &&
    (props.pending.request.candidates?.length ?? 0) > 0
  ) {
    return (
      <ComposerPermissionAnswer
        key={props.pending.id}
        request={props.pending.request}
        onAction={props.onAction}
      />
    );
  }
  const allow = answerPayloadOf(props.pending, { kind: 'allow' });
  const allowWorkspace = answerPayloadOf(props.pending, { kind: 'allow-workspace' });
  return (
    <div className={styles.actions}>
      {props.pending.request.type === 'permission' ? (
        <p data-approval-target data-selectable>
          {approvalViolationTarget(props.pending.request.violation)}
        </p>
      ) : null}
      {allow === undefined ? null : (
        <Button
          type="primary"
          htmlType="button"
          data-answer-allow
          onClick={() => {
            props.onAction({ kind: 'allow' });
          }}
        >
          允许一次
        </Button>
      )}
      {allowWorkspace === undefined ? null : (
        <Button
          htmlType="button"
          data-answer-allow-workspace
          onClick={() => {
            props.onAction({ kind: 'allow-workspace' });
          }}
        >
          此工作区始终允许
        </Button>
      )}
      <Button
        htmlType="button"
        data-answer-reject
        onClick={() => {
          props.onAction({ kind: 'reject' });
        }}
      >
        拒绝
      </Button>
      <Button
        htmlType="button"
        data-answer-cancel
        onClick={() => {
          props.onAction({ kind: 'cancel' });
        }}
      >
        取消
      </Button>
    </div>
  );
}

function InputAnswer(props: {
  request: InputRequest;
  pendingId: string;
  sendShortcut: ComposerSendShortcut;
  onAction: (action: AnswerAction) => void;
}) {
  const [draft, setDraft] = useState(props.request.defaultValue ?? '');
  useEffect(() => {
    setDraft('');
  }, [props.pendingId]);
  const choices = props.request.choices ?? [];
  if (props.request.url !== undefined) {
    return <UrlAnswer request={props.request} onAction={props.onAction} />;
  }
  if (choices.length > 0) {
    return (
      <ComposerChoiceCard
        pendingId={props.pendingId}
        prompt={props.request.prompt}
        choices={choices}
        multiple={props.request.multiple === true}
        allowCustom={props.request.allowCustom !== false}
        sendShortcut={props.sendShortcut}
        onAction={props.onAction}
      />
    );
  }
  const multiline = props.request.multiline === true;
  return (
    <>
      <RequestPrompt text={props.request.prompt} />
      <Input.TextArea
        variant="borderless"
        className={styles.field ?? ''}
        data-answer-text=""
        rows={multiline ? 4 : 1}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onKeyDown={(event) => {
          const intent = answerEnterIntent(props.sendShortcut, event.nativeEvent);
          if (intent === 'native') {
            return;
          }
          event.preventDefault();
          if (intent === 'line-break') {
            setDraft(insertAnswerLineBreak(event.currentTarget));
            return;
          }
          if (draft.trim() !== '') {
            props.onAction({ kind: 'text', value: draft });
          }
        }}
      />
      <div className={styles.actions}>
        <Button
          type="primary"
          htmlType="button"
          data-answer-submit
          disabled={draft.trim() === ''}
          onClick={() => {
            if (draft.trim() !== '') {
              props.onAction({ kind: 'text', value: draft });
            }
          }}
        >
          提交
        </Button>
        <Button
          htmlType="button"
          data-answer-cancel
          onClick={() => {
            props.onAction({ kind: 'cancel' });
          }}
        >
          取消
        </Button>
      </div>
    </>
  );
}

function UrlAnswer(props: { request: InputRequest; onAction: (action: AnswerAction) => void }) {
  const href = safeUrl(props.request.url ?? '');
  return (
    <div className={styles.card} data-answer-url="true">
      <div className={styles.prompt} data-answer-url-prompt="true">
        <MarkdownBody text={props.request.prompt} live={false} />
      </div>
      {href === undefined ? null : (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          data-answer-url-link="true"
          onClick={(event) => {
            if (desktopOpenerOf(window) === undefined) {
              return;
            }
            event.preventDefault();
            void openExternalLink(window, href);
          }}
        >
          {href}
        </a>
      )}
      <div className={styles.actions}>
        <Button
          type="primary"
          data-answer-url-complete="true"
          onClick={() => props.onAction({ kind: 'text', value: '' })}
        >
          已完成
        </Button>
        <Button data-answer-url-cancel="true" onClick={() => props.onAction({ kind: 'cancel' })}>
          取消
        </Button>
      </div>
    </div>
  );
}

function safeUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}
