import {
  RequestConfigurationContext,
  type ConfigurationRenderer,
} from './RequestConfigurationProvider.js';
import { Button, Input } from 'antd';
import { useContext, useEffect, useState } from 'react';

import { answerEnterIntent } from '@/features/conversation/model/requests/composer-answer-key.js';
import {
  answerPayloadOf,
  type AnswerAction,
  type RequestAnswer,
} from '@/features/conversation/model/requests/pending-request.js';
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
  const request = props.pending.request.type === 'permission' ? props.pending.request : undefined;
  const candidates = request?.candidates ?? [];
  if (candidates.length > 0) {
    return (
      <div className={styles.permissionPanel}>
        {request === undefined ? null : <PermissionSummary request={request} />}
        <div className={styles.permissionActions}>
          {candidates.map((candidate) => (
            <Button
              key={candidate.id}
              type={
                candidate.action === 'allow' && candidate.scope === 'call' ? 'primary' : 'default'
              }
              danger={candidate.action === 'deny' && candidate.scope === 'workspace'}
              htmlType="button"
              data-answer-candidate={candidate.id}
              onClick={() => {
                props.onAction({ kind: 'candidate', candidateId: candidate.id });
              }}
            >
              <span>
                {candidateLabel(candidate)}
                {candidate.matcher === undefined ? null : (
                  <small className={styles.candidateRange} data-candidate-range={candidate.id}>
                    {targetOf(candidate.matcher)}
                    {candidate.matcher.kind === 'path' && candidate.scope !== 'call'
                      ? '，包含子目录'
                      : ''}
                    {candidate.scope === 'workspace' ? '；对当前工作区的后台任务生效' : ''}
                    {candidate.scope === 'session' ? '；仅本次任务' : ''}
                  </small>
                )}
              </span>
            </Button>
          ))}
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
      </div>
    );
  }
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

function PermissionSummary(props: {
  request: Extract<PendingRequest['request'], { readonly type: 'permission' }>;
}) {
  const target = props.request.target;
  const command =
    props.request.command ??
    (props.request.violation.kind === 'command.exact'
      ? props.request.violation.command
      : undefined);
  const targetText =
    target === undefined ? targetOfViolation(props.request.violation) : targetOf(target);
  return (
    <dl className={styles.permissionSummary} data-permission-summary="true">
      {command !== undefined ? (
        <div>
          <dt>完整命令</dt>
          <dd data-approval-command>{command}</dd>
        </div>
      ) : null}
      <div>
        <dt>操作</dt>
        <dd>{props.request.toolName ?? props.request.violation.kind}</dd>
      </div>
      <div data-approval-target="true">
        <dt>目标与范围</dt>
        <dd>{targetText}</dd>
      </div>
      <div>
        <dt>运行方式</dt>
        <dd>{modeLabel(props.request.approvalMode)}</dd>
      </div>
      <div>
        <dt>风险来源</dt>
        <dd>{props.request.violation.enforcedBy === 'kernel' ? '内核强制保护' : '审批策略判定'}</dd>
      </div>
    </dl>
  );
}

function modeLabel(mode: 'standard' | 'strict' | 'autonomous' | undefined): string {
  if (mode === 'strict') {
    return '严格审批';
  }
  if (mode === 'autonomous') {
    return '自主审批';
  }
  return '标准审批';
}

function targetOf(
  target: NonNullable<Extract<PendingRequest['request'], { type: 'permission' }>['target']>,
): string {
  switch (target.kind) {
    case 'path':
      return `${target.root}（${target.access === 'read' ? '读取' : '写入'}）`;
    case 'command':
      return `${target.cwd} · ${target.shell} · ${target.sandboxMode} · ${target.commandHash}`;
    case 'network':
      return `${target.protocol}://${target.host}:${String(target.port)}`;
    case 'external-tool':
      return [target.provider, target.service, target.tool].filter(Boolean).join(' / ');
    case 'bulk-delete':
      return `${target.root}（最多 ${String(target.maxCount)} 项）`;
    case 'quota':
      return `${target.resource} ≤ ${String(target.max)}`;
    case 'exact-call':
      return `${target.toolId} · ${target.inputHash}`;
  }
}

function targetOfViolation(
  violation: Extract<PendingRequest['request'], { type: 'permission' }>['violation'],
): string {
  if (violation.kind === 'path.outside') {
    return violation.path;
  }
  if (violation.kind === 'path.changed') {
    return violation.currentPath;
  }
  if (violation.kind === 'command.exact') {
    return `${violation.cwd} · ${violation.command}`;
  }
  if (violation.kind === 'network.egress') {
    return violation.host;
  }
  if (violation.kind === 'delete.bulk') {
    return violation.root ?? violation.paths.join('\n');
  }
  if (violation.kind === 'host.tool') {
    return violation.address ?? violation.tool;
  }
  if (violation.kind === 'quota') {
    return `${violation.resource}: ${String(violation.requested)}`;
  }
  return violation.tool;
}

function candidateLabel(
  candidate: NonNullable<
    Extract<PendingRequest['request'], { readonly type: 'permission' }>['candidates']
  >[number],
): string {
  const { action, scope } = candidate;
  if (action === 'deny') {
    return scope === 'workspace' ? '在当前工作区始终拒绝此类操作' : '拒绝本次';
  }
  if (scope === 'session') {
    return '本次任务期间允许此类操作';
  }
  if (
    scope === 'workspace' &&
    candidate.matcher?.kind === 'external-tool' &&
    candidate.matcher.service !== undefined &&
    candidate.matcher.tool === undefined
  ) {
    return '当前工作区始终允许整项服务';
  }
  return scope === 'workspace' ? '当前工作区始终允许此类操作' : '允许一次';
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
        sendShortcut={props.sendShortcut}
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
          const intent = answerEnterIntent(props.sendShortcut, event.nativeEvent);
          if (intent === 'native') {
            return;
          }
          event.preventDefault();
          if (intent === 'line-break') {
            setDraft(insertAnswerLineBreak(event.currentTarget));
            return;
          }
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
