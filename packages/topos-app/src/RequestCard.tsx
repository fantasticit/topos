import { Card, Space, Tag, Typography } from 'antd';

import { MarkdownBody } from './MarkdownBody.js';
import type { GuiRow } from './transcript-model.js';
import styles from './request-card.module.css';

/**
 * 转录里的一张请求卡片。**只读**——真正的交互控件在输入区，不在这里。
 *
 * 它据 `row.status` 换脸：未决时摆问题等作答，答完之后摆问题 + 用户答了什么。
 * 此前它拿到了状态却不看，答完照旧渲染一排**空的**选项占位，屏幕上是几个灰方块。
 *
 * 位置由**它到达的先后**决定（`AppTranscript` 的 `assistantSurface`）：这张卡是
 * 对话历史里的一件事，不是一个钉在末尾的面板。
 */
export function RequestCard(props: { row: GuiRow }) {
  const type = props.row.requestType ?? 'unknown';
  const status = props.row.status;
  const choices = props.row.choiceIds ?? [];
  return (
    <Card
      size="small"
      className={styles.card ?? ''}
      data-request={props.row.id}
      data-request-type={type}
      {...(props.row.callId === undefined ? {} : { 'data-request-for': props.row.callId })}
      {...(status === undefined ? {} : { 'data-request-status': status })}
      {...(choices.length === 0 ? {} : { 'data-request-choices': choices.join(',') })}
    >
      <RequestBody row={props.row} />
    </Card>
  );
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
          <div className={styles.prompt ?? ''} data-request-prompt="" data-md="true">
            <MarkdownBody text={row.preview} live={!row.frozen} />
          </div>
        )}
        <RequestAnswerLine row={row} />
      </div>
    );
  }
  return (
    <div className={styles.body}>
      <Space size={8} wrap>
        {row.toolName === undefined ? null : <Tag variant="filled">{row.toolName}</Tag>}
        {row.violationKind === undefined ? null : <Tag variant="filled">{row.violationKind}</Tag>}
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

/**
 * 结论那一行。未决时什么都不画——那一刻还没有结论，画个占位只是骗人。
 */
function RequestAnswerLine(props: { row: GuiRow }) {
  const row = props.row;
  if (row.status === undefined || row.status === 'pending') {
    return null;
  }
  if (row.answerValue !== undefined) {
    return (
      <Typography.Paragraph className={styles.answer ?? ''} data-request-answer={row.answerValue}>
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
