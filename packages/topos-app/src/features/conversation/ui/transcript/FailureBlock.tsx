import { useRef, useState } from 'react';
import { ActionButton } from '@topos/ui/v6.js';
import {
  failureRecoveryOf,
  type RecoveryAction,
} from '@/features/conversation/model/transcript/failure-recovery.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { useFailureRecovery, type FailureRecoveryPort } from './failure-recovery-context.js';
import styles from './failure-block.module.css';

const LABELS: Record<RecoveryAction, string> = {
  retry: '重试',
  'edit-key': '修改密钥',
  'model-settings': '打开模型设置',
  'pick-model': '选择其他模型',
};

function ActionRow(props: {
  readonly row: GuiRow;
  readonly actions: readonly RecoveryAction[];
  readonly sourceKey: string | undefined;
  readonly port: FailureRecoveryPort;
}) {
  const { port } = props;
  const [retrying, setRetrying] = useState(false);
  // 同一帧里连点两下时状态还没更新，闸门得是同步的。
  const inFlight = useRef(false);
  const retry = port.retryOf(props.row.id);
  const run = (action: RecoveryAction) => {
    if (action === 'retry') {
      if (retry === undefined || inFlight.current || !port.connected) {
        return;
      }
      inFlight.current = true;
      setRetrying(true);
      void retry().finally(() => {
        inFlight.current = false;
        setRetrying(false);
      });
    } else if (action === 'pick-model') {
      port.pickModel();
    } else {
      port.openModelSettings(props.sourceKey, action === 'edit-key');
    }
  };
  // 找不到原指令就不摆「重试」——不摆点了没反应的按钮。
  const shown = props.actions.filter((action) => action !== 'retry' || retry !== undefined);
  const offline = shown.includes('retry') && !port.connected;
  return (
    <>
      <div className={styles.actions}>
        {shown.map((action, index) => (
          <ActionButton
            key={action}
            emphasis={index === 0 ? 'primary' : 'secondary'}
            size="small"
            data-recovery-action={action}
            loading={action === 'retry' && retrying}
            disabled={action === 'retry' && !port.connected}
            onClick={() => run(action)}
          >
            {LABELS[action]}
          </ActionButton>
        ))}
      </div>
      {offline ? (
        <div className={styles.hint} data-recovery-offline="true">
          后台服务未连接，连接恢复后可重试。
        </div>
      ) : null}
    </>
  );
}

/**
 * 一轮失败的三段式块（U01）：标题（发生了什么）· 说明（为什么）· 按钮（下一步）。
 * 外部原文作为证据默认收起，展开后以「{来源} 返回：」标出处、不翻译。
 * 出现时不抢焦点；标题以 `role="alert"` 播报一次。
 */
export function FailureBlock(props: { readonly row: GuiRow; readonly times: string }) {
  const port = useFailureRecovery();
  const [rawOpen, setRawOpen] = useState(false);
  const recovery = failureRecoveryOf(props.row);
  const raw = props.row.text ?? props.row.preview ?? '';
  return (
    <div
      className={styles.block}
      data-row={props.row.kind}
      data-notice-code={props.row.name}
      data-notice-level={props.row.status}
      data-notice-shape="block"
      data-failure-kind={recovery.kind}
      data-tone={recovery.kind === 'rate-limit' ? 'amber' : 'rose'}
      data-selectable
    >
      <div className={styles.title} role="alert">
        <span className={styles.glyph} aria-hidden="true">
          !
        </span>
        <span>
          {recovery.title}
          {props.times}
        </span>
      </div>
      <div className={styles.why}>{recovery.why}</div>
      {recovery.tried === undefined ? null : (
        <ul className={styles.tried}>
          {recovery.tried.map((one, index) => (
            <li key={`${one.sourceTitle}-${String(index)}`}>
              <span>{one.sourceTitle}</span>
              <span>{one.reason}</span>
            </li>
          ))}
        </ul>
      )}
      {port === undefined ? null : (
        <ActionRow
          row={props.row}
          actions={recovery.actions}
          sourceKey={recovery.sourceKey}
          port={port}
        />
      )}
      {raw === '' ? null : (
        <>
          <div className={styles.actions}>
            <ActionButton
              emphasis="tool"
              size="small"
              aria-expanded={rawOpen}
              data-recovery-raw="toggle"
              onClick={() => setRawOpen((open) => !open)}
            >
              <span aria-hidden="true">{rawOpen ? '▾' : '▸'}</span> 查看原始信息
            </ActionButton>
          </div>
          <div className={styles.evidence} hidden={!rawOpen} data-recovery-raw="body">
            {recovery.rawLabel === undefined ? null : (
              <div className={styles.hint}>{recovery.rawLabel}</div>
            )}
            <pre className={styles.raw}>{raw}</pre>
          </div>
        </>
      )}
    </div>
  );
}
