import { approvalViolationTarget } from '@/features/conversation/model/requests/approval-presentation.js';
import { Card, Space, Tag, Typography } from 'antd';
import { Button } from '@topos/ui/controls.js';
import {
  MessageCircleMore as ChatCircleDots,
  CircleCheck as CheckCircle,
  Ban as Prohibit,
  ShieldAlert as ShieldWarning,
} from '@topos/ui/icons.js';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { RequestPrompt } from '@/features/conversation/ui/requests/RequestPrompt.js';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import styles from '@/features/conversation/ui/requests/request-card.module.css';
import { requestToneOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

/** 对话记录保留请求详情，作答表单由聊天输入区承载。 */
export function RequestCard(props: { row: GuiRow }) {
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const type = props.row.requestType ?? 'unknown';
  const status = props.row.status;
  /*
   * **"还等不等人答"只算一次，由这一位说了算。**
   *
   * 来源是 `projectRequestRow`：它拿宿主给的未决名单判过一遍，未决的那些留
   * `frozen: false`，其余一律定稿。此前卡片自己按 `status` 判，而重开客户端之后
   * 落点是空的（`requestOutcomes` 只活在界面进程里）——于是一屏答过的审批集体
   * 退回「等你作答」，还各带一句"等待你的回应"，而输入区那边根本没有它们。
   */
  const pending = props.row.frozen !== true;
  useEffect(() => {
    setExpanded(false);
  }, [pending]);
  const choices = props.row.choiceIds ?? [];
  return (
    <Card
      size="small"
      tabIndex={-1}
      className={styles.card ?? ''}
      data-request={props.row.id}
      data-request-type={type}
      data-tone={requestToneOf(status, pending)}
      data-approval-scope={
        type === 'permission' ? (props.row.approvalScope ?? 'unknown') : undefined
      }
      data-approval-stage={
        type === 'permission' && (status === 'answered' || status === 'rejected')
          ? 'submitted'
          : undefined
      }
      {...(props.row.callId === undefined ? {} : { 'data-request-for': props.row.callId })}
      {...(status === undefined ? {} : { 'data-request-status': status })}
      {...(choices.length === 0 ? {} : { 'data-request-choices': choices.join(',') })}
    >
      {/*
       * 原生 `<details>` / `<summary>` 换成受控结构。
       *
       * 原生 details 的高度没法只靠 CSS 过渡（`::details-content` 太新，本仓要跑的
       * WKWebView 上不能依赖），于是从前是**箭头那一档在动、正文在跳**。换掉之后
       * summary 白送的那几样逐条补回来：触发器是真 `<button>`（回车与空格天生都能
       * 开合），带 `aria-expanded` 与指向正文容器的 `aria-controls`；收起时正文挂
       * `inert`，读屏与 Tab 都进不去。
       *
       * **`inert` 而不是 `hidden`**：`hidden` 等价 `display: none`，高度一下归零，
       * `grid-template-rows` 没有中间态可插值，过渡当场作废。
       */}
      <div className={styles.history} data-request-open={String(expanded)}>
        {/* 用 antd `Button` 而不是手写原生按钮——理由与全仓那条规矩见 `chrome-button` 用例。 */}
        <Button
          type="text"
          className={styles.historySummary ?? ''}
          data-request-disclosure="true"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => {
            setExpanded(!expanded);
          }}
        >
          <RequestHead
            type={type}
            status={status}
            pending={pending}
            approvalScope={props.row.approvalScope}
          />
        </Button>
        <div
          id={bodyId}
          className={styles.historyBody}
          data-request-body="true"
          {...(expanded ? {} : { inert: true })}
        >
          <div className={styles.historyInner}>
            <RequestBody row={props.row} />
          </div>
        </div>
      </div>
    </Card>
  );
}

/**
 * 卡片顶上那一行：**这是什么事、轮到谁了**。
 *
 * 此前没有这一行——一张审批卡是三枚裸标签（工具名、违规类型、内核拦截），用户得
 * 自己拼出"这是在问我要不要放行"。而未决与已答两种状态在屏幕上唯一的差别是底下
 * 有没有一行小字，扫一眼分不出哪张还等着他。
 */
function RequestHead(props: {
  type: string;
  status: string | undefined;
  pending: boolean;
  approvalScope: GuiRow['approvalScope'];
}) {
  const pending = props.pending;
  return (
    /* 用 `span` 不用 `div`：这一行现在长在触发器按钮里，而按钮只收 phrasing content。 */
    <span className={styles.head} data-request-head={pending ? 'pending' : 'settled'}>
      <span className={styles.headIcon} aria-hidden="true">
        <RequestIcon type={props.type} status={props.status} />
      </span>
      <span className={styles.headTitle}>
        {headTitle(props.type, pending, props.status, props.approvalScope)}
      </span>
      {pending ? (
        <span className={styles.headHint}>{props.type === 'permission' ? '待批准' : '待回答'}</span>
      ) : null}
      {!pending &&
      props.type === 'permission' &&
      (props.status === 'answered' || props.status === 'rejected') ? (
        <span className={styles.headHint}>已提交选择；实际裁决与执行结果见工具记录。</span>
      ) : null}
    </span>
  );
}

function RequestIcon(props: { type: string; status: string | undefined }): ReactNode {
  if (props.status === 'answered') {
    return <CheckCircle size={14} />;
  }
  if (props.status === 'rejected' || props.status === 'cancelled') {
    return <Prohibit size={14} />;
  }
  return props.type === 'permission' ? <ShieldWarning size={14} /> : <ChatCircleDots size={14} />;
}

function headTitle(
  type: string,
  pending: boolean,
  status: string | undefined,
  approvalScope: GuiRow['approvalScope'],
): string {
  if (type === 'permission') {
    if (pending) {
      return '审批';
    }
    if (status === 'answered') {
      return permissionConclusion('允许', approvalScope);
    }
    if (status === 'rejected') {
      return permissionConclusion('拒绝', approvalScope);
    }
    if (status === 'cancelled') {
      return '已取消';
    }
    if (status === 'unavailable') {
      return '无法应答';
    }
    return '权限请求';
  }
  if (type === 'input') {
    if (pending) {
      return '提问';
    }
    return status === 'answered' ? '已回答' : '提问记录';
  }
  return pending ? '待处理' : '请求';
}

function permissionConclusion(action: string, scope: GuiRow['approvalScope']): string {
  if (scope === 'workspace') {
    return `已提交：工作区始终${action}`;
  }
  if (scope === 'session') {
    return `已提交：本次任务${action}`;
  }
  return scope === 'call' ? `已提交：${action}本次` : `已提交${action}（范围未记录）`;
}

function RequestBody(props: { row: GuiRow }) {
  const row = props.row;
  if (row.requestType === 'input') {
    return (
      <div className={styles.body}>
        {row.preview === undefined ? null : (
          /*
           * 提问正文**是模型写的 markdown**：它会列选项、加粗、贴代码。此前这里是
           * 一个 `Typography.Paragraph` 直接吐原文，用户读到的是满屏 `**` 和反引号，
           * 而这恰恰是最需要读清楚的一屏——他要照着它做决定。
           */
          // 桌面壳整页禁选，这里是他要照着做决定的提问正文，得让他抄得走。
          <div
            className={styles.prompt ?? ''}
            data-request-prompt=""
            data-md="true"
            data-selectable
          >
            <RequestPrompt text={row.preview} />
          </div>
        )}
        <RequestAnswerLine row={row} />
      </div>
    );
  }
  if (row.violationKind === 'host.tool') {
    return <ExternalToolPermissionBody row={row} />;
  }
  if (row.originalRequest?.type === 'permission') {
    const request = row.originalRequest;
    const command =
      request.command ??
      (request.violation.kind === 'command.exact' ? request.violation.command : undefined);
    return (
      <div className={styles.body} data-selectable>
        <p>{approvalViolationTarget(request.violation)}</p>
        {command === undefined ? null : (
          <pre className={styles.originalCommand} data-approval-command>
            {command}
          </pre>
        )}
      </div>
    );
  }
  return (
    <div className={styles.body}>
      <Space size={8} wrap>
        {row.toolName === undefined ? null : <Tag variant="filled">{row.toolName}</Tag>}
        {row.violationKind === undefined ? null : (
          <Tag variant="filled" data-request-violation={row.violationKind}>
            {row.violationKind}
          </Tag>
        )}
        {row.enforcedBy === undefined ? null : (
          <Tag variant="filled" data-request-enforced={row.enforcedBy}>
            {row.enforcedBy === 'kernel' ? '内核拦截' : '策略拦截'}
          </Tag>
        )}
      </Space>
      <RequestAnswerLine row={row} />
    </div>
  );
}

function ExternalToolPermissionBody(props: { row: GuiRow }) {
  const row = props.row;
  return (
    <div className={styles.body} data-request-tool="external">
      {row.toolName === undefined ? null : (
        <span className={styles.toolName}>{toolLabelOf(row.toolName)}</span>
      )}
      {row.accessAddress === undefined ? null : (
        <div className={styles.addressRow}>
          <span className={styles.addressLabel}>访问地址</span>
          <span
            className={styles.addressValue}
            data-request-address={row.accessAddress}
            data-selectable
          >
            {row.accessAddress}
          </span>
        </div>
      )}
      <RequestAnswerLine row={row} />
    </div>
  );
}

/**
 * 结论那一行。未决时什么都不画——那一刻还没有结论，画个占位只是骗人。
 */
function RequestAnswerLine(props: { row: GuiRow }) {
  const row = props.row;
  if (row.status === undefined || row.status === 'pending') {
    return null;
  }
  if (row.requestType === 'permission') {
    return null;
  }
  if (row.answerValue !== undefined) {
    // 提问那一半加了，回答这一半不能漏——那是用户自己填的话，同样得抄得走。
    return (
      <Typography.Paragraph
        className={styles.answer ?? ''}
        data-request-answer={row.answerValue}
        data-selectable
      >
        {row.answerValue}
      </Typography.Paragraph>
    );
  }
  return (
    <Typography.Text
      type="secondary"
      className={styles.outcome ?? ''}
      data-request-outcome={row.status}
    >
      {outcomeLabel(row.status)}
    </Typography.Text>
  );
}

function outcomeLabel(status: string): string {
  if (status === 'answered') {
    return '已作答';
  }
  if (status === 'rejected') {
    return '已拒绝';
  }
  if (status === 'cancelled') {
    return '已取消';
  }
  if (status === 'unavailable') {
    return '无法应答';
  }
  return status;
}
