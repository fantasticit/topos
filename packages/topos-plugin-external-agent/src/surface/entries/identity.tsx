/**
 * 固定执行的会话里，输入框顶部的身份行（composer-addon 槽、`top`、`held`，design §23.15 S-APP-12）：
 * 运行时名 +「继续外部会话 / 执行中，可追加指令」。输入框本身是平台的通用件。
 */
import { useEffect } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { useBoundIdentity } from '../shared/binding.js';
import { reportHeight } from '../shared/platform.js';
import styles from '../shared/identity.module.css';

export function IdentityBand(props: {
  readonly client: PluginSurfaceClient;
  readonly root: HTMLElement;
}) {
  const identity = useBoundIdentity(props.client);
  useEffect(() => reportHeight(props.client, props.root), [props.client, props.root]);
  // 模型优先绑定的会话由模型菜单与会话头说明身份（S13），这一行不出。
  if (identity.binding === null || identity.binding.engineModel !== undefined) {
    return null;
  }
  return (
    <div className={styles.identity} data-external-identity="true">
      {identity.runtime === undefined ? null : (
        <strong className={styles.runtime} title={identity.runtime}>
          {identity.runtime}
        </strong>
      )}
      <span className={styles.state}>
        {identity.active ? '执行中，可追加指令' : '继续外部会话'}
      </span>
    </div>
  );
}
