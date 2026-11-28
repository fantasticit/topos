import { useState } from 'react';
import { Button } from '@topos/ui/controls.js';
import { Popover, Tooltip } from 'antd';
import { LayoutGrid } from 'lucide-react';
import { PluginSurfaceIcon } from '@/shared/ui/PluginSurfaceIcon.js';
import styles from './conversation-tool-menu.module.css';

export interface ConversationAppAction {
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  readonly description?: string | undefined;
  readonly statusReason?: string | undefined;
  readonly conversationMenu?: 'related' | 'other' | 'more' | undefined;
  readonly onToggle: () => void;
}

/** 菜单说明与分组都由公开贡献提供，平台不解释具体应用。 */
export function ConversationToolMenu(props: {
  readonly inline?: boolean;
  readonly actions: readonly ConversationAppAction[];
}) {
  const [open, setOpen] = useState(false);
  if (props.actions.length === 0) {
    return null;
  }
  if (!props.inline && props.actions.length === 1) {
    const action = props.actions[0]!;
    return (
      <Tooltip title={action.title} trigger={['hover', 'focus']}>
        <Button
          type="text"
          aria-label={action.title}
          onClick={action.onToggle}
          icon={<PluginSurfaceIcon name={action.icon} size={18} />}
        >
          {action.title}
        </Button>
      </Tooltip>
    );
  }
  if (props.inline) {
    return (
      <div className={styles.menu}>
        {props.actions.map((action) => (
          <Button
            key={action.id}
            type="text"
            onClick={action.onToggle}
            icon={<PluginSurfaceIcon name={action.icon} size={16} />}
          >
            {action.title}
          </Button>
        ))}
      </div>
    );
  }
  const groups = [
    { key: 'related', title: '与当前对话相关' },
    { key: 'other', title: '其他' },
  ] as const;
  return (
    <Popover
      trigger="click"
      open={open}
      onOpenChange={setOpen}
      placement="bottomRight"
      content={
        <div className={styles.apps} data-conversation-apps>
          {groups.map((group) => {
            const actions = props.actions.filter(
              (action) => (action.conversationMenu ?? 'other') === group.key,
            );
            return actions.length ? (
              <section key={group.key}>
                <h3>{group.title}</h3>
                {actions.map((action) => (
                  <Button
                    key={action.id}
                    type="text"
                    className={styles.app ?? ''}
                    onClick={() => {
                      setOpen(false);
                      action.onToggle();
                    }}
                    icon={<PluginSurfaceIcon name={action.icon} size={20} />}
                  >
                    <span className={styles.appCopy}>
                      <strong>{action.title}</strong>
                      <small>{action.description}</small>
                      {action.statusReason ? (
                        <small role="status">{action.statusReason}</small>
                      ) : null}
                    </span>
                  </Button>
                ))}
              </section>
            ) : null;
          })}
        </div>
      }
    >
      <Button type="text" aria-label="对话应用" icon={<LayoutGrid size={18} />} />
    </Popover>
  );
}
