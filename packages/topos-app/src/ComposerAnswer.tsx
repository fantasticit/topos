import { useEffect, useState } from 'react';
import { Button, Input } from 'antd';

import type { InputRequest } from '@topos/core/protocol';
import { ComposerChoiceCard } from './ComposerChoiceCard.js';
import {
  answerPayloadOf,
  type AnswerAction,
  type PendingRequest,
  type RequestAnswer,
} from './pending-request.js';
import styles from './composer-answer.module.css';
import { desktopOpenerOf, openExternalLink } from './open-link.js';

export function ComposerAnswer(props: {
  pending: PendingRequest;
  onAnswer: (payload: RequestAnswer) => void;
}) {
  const reply = (action: AnswerAction) => {
    const payload = answerPayloadOf(props.pending, action);
    if (payload !== undefined) {
      props.onAnswer(payload);
    }
  };
  return (
    <div
      className={styles.root}
      data-composer-answer={props.pending.id}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && props.pending.request.type === 'permission') {
          event.preventDefault();
        }
      }}
    >
      {answerBodyOf(props.pending, reply)}
    </div>
  );
}

function answerBodyOf(pending: PendingRequest, onAction: (action: AnswerAction) => void) {
  if (pending.request.type === 'input') {
    return <InputAnswer request={pending.request} pendingId={pending.id} onAction={onAction} />;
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
  const allow = answerPayloadOf(props.pending, { kind: 'allow' });
  const allowWorkspace = answerPayloadOf(props.pending, { kind: 'allow-workspace' });
  return (
    <div className={styles.actions}>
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
        onAction={props.onAction}
      />
    );
  }
  const multiline = props.request.multiline === true;
  return (
    <>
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
          if (event.key !== 'Enter' || event.shiftKey || multiline) {
            return;
          }
          event.preventDefault();
          props.onAction({ kind: 'text', value: draft });
        }}
      />
      <div className={styles.actions}>
        <Button
          type="primary"
          htmlType="button"
          data-answer-submit
          onClick={() => {
            props.onAction({ kind: 'text', value: draft });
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
      <p className={styles.prompt}>{props.request.prompt}</p>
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
