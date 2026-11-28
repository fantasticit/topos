import {
  ChevronDown as CaretDown,
  MessageCircleMore as ChatCircleDots,
  Check,
  CircleCheck as CheckCircle,
  LoaderCircle as CircleNotch,
  Clock,
  ListFilter as FunnelSimple,
  CircleAlert as WarningCircle,
} from '@topos/ui/icons.js';
import { Button } from '@topos/ui/controls.js';
import { Popover } from 'antd';
import type { ComponentType } from 'react';
import { useTaskManagement } from '@/features/conversation/index.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import styles from '@/shared/ui/sidebar.module.css';

/** 列表标题只负责状态筛选，收件箱模式统一由顶部清单按钮切换。 */
export function SidebarTaskFilter(props: {
  phase: 'all' | UiSession['phase'];
  loading: boolean;
  onPhase(phase: 'all' | UiSession['phase']): void;
}) {
  const management = useTaskManagement();
  return (
    <Popover
      placement="bottomLeft"
      trigger="click"
      content={
        <div className={styles.taskFilters} data-task-filters="true">
          {SESSION_FILTERS.map((filter) => {
            const Icon = filter.Icon;
            const active = management?.mode !== 'inbox' && props.phase === filter.value;
            return (
              <Button
                key={filter.value}
                type="text"
                size="small"
                block
                icon={<Icon size={14} />}
                data-task-filter={filter.value}
                data-active={String(active)}
                data-tone={filter.tone}
                aria-pressed={active}
                onClick={() => {
                  props.onPhase(filter.value);
                }}
              >
                <span className={styles.filterLabel}>{filter.label}</span>
                {active ? <Check className={styles.filterCheck} size={14} /> : null}
              </Button>
            );
          })}
        </div>
      }
    >
      <Button
        type="text"
        size="small"
        className={styles.sectionToggle ?? ''}
        aria-label="选择任务视图"
        title="选择任务视图"
        data-session-filter-toggle="true"
        data-filter-active={String(props.phase !== 'all' || management?.mode === 'inbox')}
        aria-busy={props.loading}
      >
        <span>
          {management?.mode === 'inbox'
            ? '收件箱'
            : SESSION_FILTERS.find((filter) => filter.value === props.phase)?.label}
        </span>
        <CaretDown size={14} />
      </Button>
    </Popover>
  );
}

const SESSION_FILTERS: readonly {
  value: 'all' | UiSession['phase'];
  label: string;
  Icon: ComponentType<{ size?: number }>;
  tone: 'slate' | 'blue' | 'amber' | 'rose' | 'green';
}[] = [
  { value: 'all', label: '全部任务', Icon: FunnelSimple, tone: 'slate' },
  { value: 'running', label: '进行中', Icon: CircleNotch, tone: 'blue' },
  { value: 'queued', label: '排队中', Icon: Clock, tone: 'blue' },
  { value: 'needs-input', label: '待确认', Icon: ChatCircleDots, tone: 'amber' },
  { value: 'error', label: '失败', Icon: WarningCircle, tone: 'rose' },
  { value: 'idle', label: '可继续', Icon: CheckCircle, tone: 'green' },
];
