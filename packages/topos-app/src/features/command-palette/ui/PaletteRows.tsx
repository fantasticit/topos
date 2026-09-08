import {
  Archive,
  CircleAlert,
  Clock,
  CornerDownLeft,
  FileText,
  Folder,
  Globe,
  Loader,
  MessageCircleQuestion,
  MessageSquare,
  Plus,
  Search,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import { Button } from 'antd';
import type { ReactNode } from 'react';

import { SESSION_PHASE_LABELS, relativeSessionTime } from '@/features/conversation/model/index.js';
import { shortcutLabel } from '@/features/preferences/index.js';

import type { PaletteGroup, PaletteItem } from '../model/palette-types.js';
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
  command: 'blue',
  file: 'green',
  workspace: 'cyan',
  extra: 'violet',
};

function iconOf(item: PaletteItem): LucideIcon {
  if (item.danger === true) {
    return Archive;
  }
  if (item.action.type === 'new-task' || item.action.type === 'new-task-with') {
    return Plus;
  }
  return KIND_ICONS[item.kind];
}

export function PaletteRow(props: {
  readonly item: PaletteItem;
  readonly active: boolean;
  readonly now: number;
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
      <span
        className={styles.badge}
        data-tone={item.danger === true ? 'danger' : KIND_TONES[item.kind]}
      >
        <Icon size={14} />
      </span>
      <span className={styles.title}>{item.title}</span>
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
