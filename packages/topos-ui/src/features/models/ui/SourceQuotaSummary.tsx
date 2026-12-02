/**
 * Q02：输入区底部的当前来源额度摘要，点开为锚定的「订阅额度」详情。
 *
 * 同一个数字同一时刻只出现一处：模型菜单打开时（`hidden`）摘要整块让位给组头；详情打开时
 * 触发器改说「订阅额度」，数字只留在详情里。尚未更新时用替代文字，不显示 0%；暂不可用与
 * 不提供订阅额度时整块不摆（判据 `quotaShownInSummary`）。
 * 键盘：触发器可聚焦，回车 / 空格开合，Esc 关闭；详情不含可聚焦元素，焦点始终在触发器上。
 */
import { Popover } from 'antd';
import { useId, useState, type KeyboardEvent } from 'react';
import { ActionButton } from '../../../v6.js';
import {
  QUOTA_STALE_TEXT,
  QUOTA_TITLE,
  quotaCapturedText,
  quotaRemainingText,
  quotaResetText,
  quotaShownInSummary,
  type EffectiveQuota,
} from '../model/source-quota.js';
import { QuotaBar } from './SourceQuotaMeter.js';
import styles from './source-quota.module.css';

interface SummaryProps {
  readonly sourceTitle: string;
  readonly quota: EffectiveQuota;
  readonly now: number;
  /** 模型菜单打开时为真：摘要让位，详情随之收起。 */
  readonly hidden: boolean;
}

function Remaining(props: { readonly sourceTitle: string; readonly percent: number }) {
  return (
    <span>
      {props.sourceTitle} ·{' '}
      <span data-quota-percent={props.percent}>{quotaRemainingText(props.percent)}</span>
    </span>
  );
}

function Detail(props: SummaryProps & { readonly id: string }) {
  const titleId = `${props.id}-title`;
  const { quota } = props;
  return (
    <div
      id={props.id}
      role="group"
      aria-labelledby={titleId}
      className={styles.detail}
      data-quota-detail
      data-quota-state={quota.state}
    >
      <span id={titleId} className={styles.detailTitle}>
        {QUOTA_TITLE}
      </span>
      {quota.state === 'available' && quota.remainingPercent !== undefined ? (
        <>
          <p>
            <Remaining sourceTitle={props.sourceTitle} percent={quota.remainingPercent} />
          </p>
          <QuotaBar percent={quota.remainingPercent} />
          {quota.resetsAt === undefined ? null : (
            <p data-quota-reset>{quotaResetText(quota.resetsAt, props.now)}</p>
          )}
          {quota.capturedAt === undefined ? null : (
            <p className={styles.muted} data-quota-captured>
              {quotaCapturedText(quota.capturedAt, props.now)}
            </p>
          )}
        </>
      ) : (
        <p>{QUOTA_STALE_TEXT}</p>
      )}
    </div>
  );
}

function summaryLabel(props: SummaryProps, open: boolean) {
  if (open) {
    return <span>{QUOTA_TITLE}</span>;
  }
  const { quota } = props;
  return quota.state === 'available' && quota.remainingPercent !== undefined ? (
    <Remaining sourceTitle={props.sourceTitle} percent={quota.remainingPercent} />
  ) : (
    <span>{QUOTA_STALE_TEXT}</span>
  );
}

export function SourceQuotaSummary(props: SummaryProps) {
  const [requested, setRequested] = useState(false);
  const id = useId();
  const open = requested && !props.hidden;
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      setRequested(false);
    }
  };
  if (!quotaShownInSummary(props.quota)) {
    return null;
  }
  return (
    <div className={styles.summary} data-quota-summary hidden={props.hidden}>
      {props.hidden ? null : (
        <Popover
          open={open}
          onOpenChange={setRequested}
          trigger="click"
          placement="topRight"
          arrow={false}
          content={<Detail {...props} id={id} />}
        >
          <ActionButton
            emphasis="tool"
            size="small"
            className={styles.summaryTrigger ?? ''}
            data-quota-trigger
            data-quota-state={props.quota.state}
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onKeyDown={closeOnEscape}
          >
            {summaryLabel(props, open)}
          </ActionButton>
        </Popover>
      )}
    </div>
  );
}
