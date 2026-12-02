import { createPortal } from 'react-dom';
import { Tooltip } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { useConversationHeader } from '@/features/conversation/index.js';
import { PluginSurfaceIcon } from '@/shared/ui/PluginSurfaceIcon.js';
import type { ConversationAppAction } from './ConversationToolMenu.js';
import styles from './conversation-header-addons.module.css';

/** 可用的会话观察面各自提供直接入口，不再依赖菜单分组。 */
export function ConversationHeaderAddons({
  actions,
}: {
  readonly actions: readonly ConversationAppAction[];
}) {
  const header = useConversationHeader();
  return header.target
    ? createPortal(
        actions.map((action) => (
          <Tooltip key={action.id} title={action.title} trigger={['hover', 'focus']}>
            <Button
              type="text"
              htmlType="button"
              className={styles.entry ?? ''}
              data-conversation-overlay-entry={action.id}
              aria-label={action.title}
              onClick={action.onToggle}
              icon={<PluginSurfaceIcon name={action.icon} size={18} />}
            />
          </Tooltip>
        )),
        header.target,
      )
    : null;
}
