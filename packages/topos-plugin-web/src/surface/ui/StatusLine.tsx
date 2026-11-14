/**
 * 一行状态（S-WEB-06）。可用与直连是一句说明、不摆标记；偏离缺省的档带图形 + 标题文字，颜色只是第三重。
 */
import { WarningCircle } from '@phosphor-icons/react';
import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';

import type { StatusCopy } from './status-copy.js';
import styles from './web-settings.module.css';

export function StatusLine(props: {
  readonly copy: StatusCopy;
  readonly kind: string;
  readonly scope: 'search' | 'network';
  readonly onResetProvider?: (() => void) | undefined;
  readonly resetting?: boolean | undefined;
}) {
  const { copy } = props;
  const data = { [`data-web-${props.scope}-status`]: props.kind };
  if (copy.tone === 'plain') {
    return (
      <p className={styles.plain} {...data} data-web-status-tone="plain">
        {copy.parts.map((part, index) =>
          part.code === true ? (
            <span key={index} className={styles.mono}>
              {part.text}
            </span>
          ) : (
            <span key={index}>{part.text}</span>
          ),
        )}
        {copy.origin === undefined ? null : <span className={styles.origin}> · {copy.origin}</span>}
      </p>
    );
  }
  return (
    <div className={styles.status} {...data} data-web-status-tone="warn" role="status">
      <WarningCircle className={styles.glyphWarn} size={20} weight="regular" aria-hidden="true" />
      <div className={styles.statusBody}>
        <p className={styles.what}>{copy.what}</p>
        <p className={styles.why}>{copy.why}</p>
        {copy.resetProvider === true && props.onResetProvider !== undefined ? (
          <div className={styles.actions}>
            <WaitButton
              data-web-reset-provider="true"
              waiting={props.resetting === true}
              onClick={props.onResetProvider}
            >
              恢复默认搜索服务
            </WaitButton>
          </div>
        ) : null}
      </div>
    </div>
  );
}
