import {
  Archive,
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
import { useState, type ComponentType } from 'react';
import type { UiSession } from '@/features/conversation/model/index.js';
import styles from '@/shared/ui/sidebar.module.css';

/**
 * 侧栏任务视图：按状态筛，或换成「已归档」那一份列表。
 *
 * 「已归档」不是状态——它换掉的是整份列表的来源（宿主的归档清单），所以与状态各档之间
 * 用分隔线隔开，排在最后。
 */
export type SidebarTaskView = 'all' | UiSession['phase'] | 'archived';

/** 列表标题负责状态筛选与已归档视图。 */
export function SidebarTaskFilter(props: {
  phase: SidebarTaskView;
  loading: boolean;
  /** 能不能看已归档任务（没连上后台服务时没有这一档）。 */
  archivedAvailable?: boolean;
  onPhase(phase: SidebarTaskView): void;
}) {
  const [open, setOpen] = useState(false);
  const choose = (value: SidebarTaskView) => {
    props.onPhase(value);
    setOpen(false);
  };
  return (
    <Popover
      placement="bottomLeft"
      trigger="click"
      open={open}
      onOpenChange={setOpen}
      content={
        <div className={styles.taskFilters} data-task-filters="true">
          {SESSION_FILTERS.map((filter) => (
            <FilterButton
              key={filter.value}
              filter={filter}
              active={props.phase === filter.value}
              onClick={choose}
            />
          ))}
          {props.archivedAvailable === true ? (
            <>
              <div className={styles.filterDivider} role="separator" />
              <FilterButton
                filter={ARCHIVED_FILTER}
                active={props.phase === 'archived'}
                onClick={choose}
              />
            </>
          ) : null}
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
        data-filter-active={String(props.phase !== 'all')}
        aria-busy={props.loading}
      >
        <span>{labelOf(props.phase)}</span>
        <CaretDown size={14} />
      </Button>
    </Popover>
  );
}

interface FilterOption {
  value: SidebarTaskView;
  label: string;
  Icon: ComponentType<{ size?: number }>;
  tone: 'slate' | 'blue' | 'amber' | 'rose' | 'green';
}

function FilterButton(props: {
  filter: FilterOption;
  active: boolean;
  onClick: (value: SidebarTaskView) => void;
}) {
  const { filter, active } = props;
  const Icon = filter.Icon;
  return (
    <Button
      type="text"
      size="small"
      block
      icon={<Icon size={14} />}
      data-task-filter={filter.value}
      data-active={String(active)}
      data-tone={filter.tone}
      aria-pressed={active}
      onClick={() => {
        props.onClick(filter.value);
      }}
    >
      <span className={styles.filterLabel}>{filter.label}</span>
      {active ? <Check className={styles.filterCheck} size={14} /> : null}
    </Button>
  );
}

function labelOf(view: SidebarTaskView): string | undefined {
  return view === 'archived'
    ? ARCHIVED_FILTER.label
    : SESSION_FILTERS.find((filter) => filter.value === view)?.label;
}

const ARCHIVED_FILTER: FilterOption = {
  value: 'archived',
  label: '已归档',
  Icon: Archive,
  tone: 'slate',
};

const SESSION_FILTERS: readonly FilterOption[] = [
  { value: 'all', label: '全部任务', Icon: FunnelSimple, tone: 'slate' },
  { value: 'running', label: '进行中', Icon: CircleNotch, tone: 'blue' },
  { value: 'queued', label: '排队中', Icon: Clock, tone: 'blue' },
  { value: 'needs-input', label: '待确认', Icon: ChatCircleDots, tone: 'amber' },
  { value: 'error', label: '失败', Icon: WarningCircle, tone: 'rose' },
  { value: 'idle', label: '可继续', Icon: CheckCircle, tone: 'green' },
];
