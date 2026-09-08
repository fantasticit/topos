import {
  Archive,
  Bot,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock,
  CornerDownLeft,
  FileText,
  Folder,
  Globe,
  LayoutGrid,
  Library,
  Loader,
  Maximize,
  MessageCircleQuestion,
  MessageSquare,
  Moon,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Settings,
  Sparkles,
  Square,
  Type,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Button } from 'antd';
import type { ReactNode } from 'react';

import { SESSION_PHASE_LABELS, relativeSessionTime } from '@/features/conversation/model/index.js';
import { shortcutLabel } from '@/features/preferences/index.js';

import type { PaletteAction, PaletteGroup, PaletteItem } from '../model/palette-types.js';
import styles from './command-palette.module.css';

/** 行的 DOM id：`aria-activedescendant` 要指得到它，而结果 id 里带冒号和斜杠。 */
export function rowDomId(id: string): string {
  return `palette-row-${id.replaceAll(/[^\w-]/g, '_')}`;
}

const KIND_ICONS: Readonly<Record<PaletteItem['kind'], LucideIcon>> = {
  task: MessageSquare,
  command: Settings,
  file: FileText,
  workspace: Folder,
  extra: Globe,
};

const PHASE_ICONS: Readonly<Record<string, LucideIcon>> = {
  'needs-input': MessageCircleQuestion,
  error: CircleAlert,
  queued: Clock,
  running: Loader,
};

const KIND_TONES: Readonly<Record<PaletteItem['kind'], string>> = {
  task: 'slate',
  command: 'slate',
  file: 'green',
  workspace: 'cyan',
  extra: 'violet',
};

/**
 * 图标按**这一行会做什么**给，不是按它属于哪一类给。
 *
 * 十几条命令共用一枚齿轮时，列表读起来是一片相同的灰点——用户只能靠读字找行，
 * 而图标本该替他先筛一遍。
 */
const ACTION_ICONS: Partial<Record<PaletteAction['type'], LucideIcon>> = {
  'new-task': Plus,
  'new-task-with': Plus,
  noop: X,
  'open-session': MessageSquare,
  'focus-sidebar-session': PanelLeft,
  'select-workspace': Folder,
  'reveal-workspace': Folder,
  'open-file': FileText,
  'reveal-file': FileText,
  'open-settings': Settings,
  'toggle-sidebar': PanelLeft,
  'toggle-artifacts': PanelRight,
  'toggle-scheme': Moon,
  'toggle-fullscreen': Maximize,
  'focus-composer': Type,
  'stop-generation': Square,
  'previous-task': ChevronLeft,
  'next-task': ChevronRight,
  'expand-scope': Globe,
  'set-scope': Folder,
};

const ROUTE_ICONS: Readonly<Record<string, LucideIcon>> = {
  workspaces: Folder,
  assistants: Bot,
  library: Library,
  'expert-skills': Sparkles,
  connectors: LayoutGrid,
};

const ROUTE_TONES: Readonly<Record<string, string>> = {
  workspaces: 'cyan',
  assistants: 'violet',
  library: 'green',
  'expert-skills': 'amber',
  connectors: 'slate',
};

function iconOf(item: PaletteItem): LucideIcon {
  if (item.danger === true) {
    return Archive;
  }
  if (item.action.type === 'route') {
    return ROUTE_ICONS[item.action.route] ?? KIND_ICONS[item.kind];
  }
  return ACTION_ICONS[item.action.type] ?? KIND_ICONS[item.kind];
}

function toneOf(item: PaletteItem): string {
  if (item.danger === true) {
    return 'danger';
  }
  if (item.action.type === 'route') {
    return ROUTE_TONES[item.action.route] ?? 'slate';
  }
  if (item.action.type === 'new-task' || item.action.type === 'new-task-with') {
    return 'blue';
  }
  return KIND_TONES[item.kind];
}

/**
 * 把命中的那一段标出来。**用户要看得出"这一行为什么会出现在这里"**——尤其是命中在
 * 标题中段、或者命中的其实是文件扩展名的时候。
 *
 * 只标第一处：一行标题里同一个词出现两次时，第二处不标也不会让人误解，而把切分做成
 * 全局匹配要多一层循环与 key，不值。
 */
function marked(title: string, needle: string) {
  const at = needle === '' ? -1 : title.toLowerCase().indexOf(needle);
  if (at < 0) {
    return title;
  }
  return (
    <>
      {title.slice(0, at)}
      <mark className={styles.mark}>{title.slice(at, at + needle.length)}</mark>
      {title.slice(at + needle.length)}
    </>
  );
}

export function PaletteRow(props: {
  readonly item: PaletteItem;
  readonly active: boolean;
  readonly now: number;
  /** 已经规范过的查询（去空白、转小写）。空串即不标。 */
  readonly needle?: string | undefined;
  readonly onRun: (item: PaletteItem) => void;
  readonly onHover?: ((item: PaletteItem) => void) | undefined;
}) {
  const { item } = props;
  const Icon = iconOf(item);
  const disabled = item.disabledReason !== undefined;
  const PhaseIcon = item.phase === undefined ? undefined : PHASE_ICONS[item.phase];
  return (
    <Button
      type="text"
      htmlType="button"
      role="option"
      id={rowDomId(item.id)}
      aria-selected={props.active}
      aria-disabled={disabled}
      data-palette-row={item.id}
      data-active={String(props.active)}
      data-disabled={String(disabled)}
      data-danger={item.danger === true ? 'true' : 'false'}
      className={styles.row ?? ''}
      // 选中态跟着鼠标走，好让"看得见的那一行"与"回车会执行的那一行"永远是同一行。
      onMouseMove={() => {
        if (!props.active) {
          props.onHover?.(item);
        }
      }}
      onClick={() => props.onRun(item)}
    >
      <span className={styles.badge} data-tone={toneOf(item)}>
        <Icon size={14} />
      </span>
      <span className={styles.title}>{marked(item.title, props.needle ?? '')}</span>
      {item.subtitle === undefined ? null : <span className={styles.sub}>{item.subtitle}</span>}
      {item.disabledReason === undefined ? null : (
        <span className={styles.sub}>{item.disabledReason}</span>
      )}
      {item.phase === undefined || PhaseIcon === undefined ? null : (
        <span className={styles.state} data-phase={item.phase}>
          <PhaseIcon size={12} />
          {SESSION_PHASE_LABELS[item.phase]}
        </span>
      )}
      {item.at === undefined ? null : (
        <span className={styles.meta}>{relativeSessionTime(item.at, props.now)}</span>
      )}
      {item.meta === undefined ? null : <span className={styles.meta}>{item.meta}</span>}
      {item.binding === undefined ? null : (
        <span className={styles.key}>{shortcutLabel(item.binding)}</span>
      )}
      {props.active && !disabled ? (
        <span className={styles.enter}>
          <CornerDownLeft size={12} />
        </span>
      ) : null}
    </Button>
  );
}

export function PaletteGroups(props: {
  readonly groups: readonly PaletteGroup[];
  readonly activeId: string | undefined;
  readonly now: number;
  readonly needle?: string | undefined;
  readonly onRun: (item: PaletteItem) => void;
  readonly onHover: (item: PaletteItem) => void;
}) {
  return (
    <>
      {props.groups.map((group) => (
        <div key={group.id}>
          <div className={styles.group} role="presentation">
            {group.title}
            {group.hint === undefined ? null : (
              <span className={styles.groupHint}>{group.hint}</span>
            )}
          </div>
          {group.items.map((item) => (
            <PaletteRow
              key={item.id}
              item={item}
              active={item.id === props.activeId}
              now={props.now}
              needle={props.needle}
              onRun={props.onRun}
              onHover={props.onHover}
            />
          ))}
        </div>
      ))}
    </>
  );
}

/** 空态、失败与破坏性确认共用的那一块说明。**三段式的第三段由调用方摆成可执行的行。** */
function noticeIcon(kind: 'empty' | 'error' | 'confirm') {
  if (kind === 'error') {
    return <CircleAlert size={14} />;
  }
  return kind === 'confirm' ? <Archive size={14} /> : <Search size={14} />;
}

export function PaletteNotice(props: {
  readonly kind: 'empty' | 'error' | 'confirm';
  readonly title: string;
  readonly body: string;
  readonly children?: ReactNode;
}) {
  return (
    <div
      className={styles.notice}
      data-palette-notice={props.kind}
      {...(props.kind === 'confirm' ? { 'data-palette-confirm': '' } : {})}
      role="status"
    >
      <span className={styles.badge} data-tone={props.kind === 'error' ? 'danger' : 'slate'}>
        {noticeIcon(props.kind)}
      </span>
      <div>
        <h4 className={styles.noticeTitle}>{props.title}</h4>
        <p className={styles.noticeBody}>{props.body}</p>
        {props.children}
      </div>
    </div>
  );
}
