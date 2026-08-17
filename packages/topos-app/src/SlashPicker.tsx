import { useEffect, useRef, type Ref } from 'react';
import { Sparkles, UserRound } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import type { SlashPick, SlashPickKind } from './slash-picker.js';
import { cx } from './cx.js';
import styles from './slash-picker.module.css';

const ICONS: Readonly<Record<SlashPickKind, LucideIcon>> = {
  skill: Sparkles,
  expert: UserRound,
};

const SECTIONS: readonly { kind: SlashPickKind; name: string }[] = [
  { kind: 'skill', name: 'skills' },
  { kind: 'expert', name: 'experts' },
];

export function SlashPicker(props: {
  items: readonly SlashPick[];
  active: number;
  onHover: (index: number) => void;
  onPick: (item: SlashPick) => void;
}) {
  const activeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const node = activeRef.current;
    if (node !== null && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [props.active]);
  return (
    <div className={styles.panel} data-slash-menu="true" role="listbox">
      {SECTIONS.map((section) => {
        const rows = props.items
          .map((item, index) => ({ item, index }))
          .filter((row) => row.item.kind === section.kind);
        if (rows.length === 0) {
          return null;
        }
        return (
          <div key={section.kind} className={styles.section} data-slash-section={section.name}>
            {rows.map(({ item, index }) => (
              <SlashRow
                key={`${item.kind}:${item.id}`}
                item={item}
                index={index}
                active={index === props.active}
                activeRef={index === props.active ? activeRef : undefined}
                onHover={props.onHover}
                onPick={props.onPick}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function SlashRow(props: {
  item: SlashPick;
  index: number;
  active: boolean;
  activeRef: Ref<HTMLButtonElement> | undefined;
  onHover: (index: number) => void;
  onPick: (item: SlashPick) => void;
}) {
  const Icon = ICONS[props.item.kind];
  return (
    <button
      ref={props.activeRef}
      type="button"
      role="option"
      className={cx(styles.row, props.active && styles.rowActive)}
      aria-selected={props.active}
      data-asset-id={props.item.id}
      data-asset-kind={props.item.kind}
      {...(props.active ? { 'data-slash-active': 'true' } : {})}
      onMouseEnter={() => {
        props.onHover(props.index);
      }}
      onClick={() => {
        props.onPick(props.item);
      }}
    >
      <Icon size={16} className={styles.icon ?? ''} aria-hidden />
      <span className={styles.title}>{props.item.title}</span>
      {props.item.summary === '' ? null : (
        <span className={styles.summary}>{props.item.summary}</span>
      )}
    </button>
  );
}
