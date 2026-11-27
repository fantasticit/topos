import { Button } from '@topos/ui/controls.js';
import { CircleX as XCircle } from '@topos/ui/icons.js';
import { useState } from 'react';

import { BRAND_NAME } from '../../../shared/lib/brand.js';
import styles from './plugin-commands-alert.module.css';

/**
 * 命令列表读取失败（design §23.6 S-PLUGIN-A2-05）。
 *
 * 与「全部生效」**在结构上就不同**：后者什么都不画，这里是页签正文顶部一条
 * `role="alert"`。三段式：发生了什么 / 为什么、影响是什么 / 下一步。「重试」在提示内，
 * Tab 顺序排在页签之后、第一张卡之前；重试进行中禁用并改写成「正在重试」。
 *
 * `stale`：此前读成功过一次，页面上那几段是上一次的结果——要说出来，不让用户把旧表
 * 当成此刻的事实。
 */
export function PluginCommandsAlert(props: {
  readonly stale: boolean;
  readonly onRetry?: (() => Promise<void>) | undefined;
}) {
  const [retrying, setRetrying] = useState(false);
  const retry =
    props.onRetry === undefined
      ? undefined
      : () => {
          setRetrying(true);
          void props.onRetry?.().finally(() => setRetrying(false));
        };
  return (
    <div
      role="alert"
      className={styles.alert}
      data-plugin-commands-error={props.stale ? 'stale' : 'empty'}
    >
      <XCircle size={16} aria-hidden="true" className={styles.icon} />
      <strong className={styles.title}>无法确认插件命令是否生效</strong>
      <p className={styles.body} data-selectable>
        读取插件命令列表时未收到有效响应，因此本页暂时无法列出未生效的命令，
        {props.stale ? '以下为上一次读取的结果。' : '输入框中的插件命令也暂不可用。'}
        {retry === undefined
          ? `请重新启动 ${BRAND_NAME}。`
          : `请点击「重试」；如仍失败，请重新启动 ${BRAND_NAME}。`}
      </p>
      {retry === undefined ? null : (
        <Button
          size="small"
          className={styles.retry ?? ''}
          disabled={retrying}
          data-plugin-commands-retry="true"
          onClick={retry}
        >
          {retrying ? '正在重试' : '重试'}
        </Button>
      )}
    </div>
  );
}
