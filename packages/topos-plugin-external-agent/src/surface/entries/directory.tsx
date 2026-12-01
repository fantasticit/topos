/**
 * 固定执行的会话里，工具条上的执行目录（composer-addon 槽、`popover`、`held`，design §23.15 S-APP-12）：
 * 触发钮上是目录的末端名（经 `caption` 交给平台），浮层里是完整路径。目录在绑定时定下，这里只读。
 * 模型优先持有的会话（P1-c §7 / S13）不画这一块：平台 `held` 判据已排除 `engineHeld`。
 */
import { useEffect } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { pathTail, shortWorkdirOf } from '../model/binding-identity.js';
import { useBoundIdentity } from '../shared/binding.js';
import { reportHeight } from '../shared/platform.js';
import styles from '../shared/identity.module.css';

const CAPTION_LIMIT = 24;

export function DirectoryPopover(props: {
  readonly client: PluginSurfaceClient;
  readonly root: HTMLElement;
}) {
  const { client } = props;
  const identity = useBoundIdentity(client);
  const project = identity.binding?.project ?? '';
  useEffect(() => reportHeight(client, props.root), [client, props.root]);
  useEffect(() => {
    const caption = pathTail(project).slice(0, CAPTION_LIMIT);
    if (caption !== '') {
      void client
        .report({ caption, label: `执行目录：${project}`.slice(0, 60) })
        .catch(() => undefined);
    }
  }, [client, project]);
  return (
    <div className={styles.directory} data-external-directory={project}>
      <span className={styles.path} title={project}>
        {shortWorkdirOf(project)}
      </span>
      <span className={styles.hint}>此会话的执行目录在开始时确定，如需换目录请新建任务。</span>
    </div>
  );
}
