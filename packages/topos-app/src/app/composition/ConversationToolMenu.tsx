import { Button } from '@topos/ui/controls.js';
import { Dropdown } from 'antd';
import { ChevronDown } from 'lucide-react';
import { PluginSurfaceIcon } from '@/shared/ui/PluginSurfaceIcon.js';
import styles from './conversation-tool-menu.module.css';

/** 低频表单按需打开，工具正文不在任务右栏常驻堆叠。 */
export function ConversationToolMenu(props: {
  readonly actions: readonly {
    readonly id: string;
    readonly title: string;
    readonly icon: string;
    readonly onToggle: () => void;
  }[];
}) {
  if (props.actions.length === 0) {
    return null;
  }
  return (
    <div className={styles.tools}>
      <Dropdown
        trigger={['click']}
        menu={{
          items: props.actions.map((action) => ({
            key: action.id,
            label: action.title,
            icon: <PluginSurfaceIcon name={action.icon} size={14} />,
          })),
          onClick: ({ key }) => props.actions.find((action) => action.id === key)?.onToggle(),
        }}
      >
        <Button type="text" size="small">
          任务工具
          <ChevronDown size={14} />
        </Button>
      </Dropdown>
    </div>
  );
}
