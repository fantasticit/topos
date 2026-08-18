import { useEffect, useRef } from 'react';
import { Button } from 'antd';

import { AgentIcon } from './AgentIcon.js';
import { expertIdentityOf, toneOfName, type AgentIdentity } from './agent-identity.js';
import { revealInView, type SlashPick, type SlashPickKind } from './slash-picker.js';
import { cx } from './cx.js';
import styles from './slash-picker.module.css';

/**
 * 这一行**是谁**。专家走自己那份身份（调研员的望远镜、审阅员的核对板……），
 * 技能走一枚拼图 + 按名字定的色调——此前两类各一个灰图标，一列十几行只能读名字。
 */
function pickIdentity(kind: SlashPickKind, id: string): AgentIdentity {
  return kind === 'expert'
    ? expertIdentityOf(id)
    : { label: id, tone: toneOfName(id), icon: 'puzzle' };
}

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
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = panelRef.current;
    const row = panel?.querySelector('[data-slash-active="true"]');
    if (panel !== null && row instanceof HTMLElement) {
      revealInView(panel, row);
    }
  }, [props.active, props.items]);
  return (
    <div ref={panelRef} className={styles.panel} data-slash-menu="true" role="listbox">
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
  onHover: (index: number) => void;
  onPick: (item: SlashPick) => void;
}) {
  const identity = pickIdentity(props.item.kind, props.item.id);
  return (
    <Button
      type="text"
      htmlType="button"
      block
      role="option"
      className={cx(styles.row, props.active && styles.rowActive)}
      aria-selected={props.active}
      data-asset-id={props.item.id}
      data-asset-kind={props.item.kind}
      {...(props.active ? { 'data-slash-active': 'true' } : {})}
      icon={
        <span className={styles.icon} data-tone={identity.tone} aria-hidden="true">
          <AgentIcon icon={identity.icon} size={14} />
        </span>
      }
      onMouseEnter={() => {
        props.onHover(props.index);
      }}
      onClick={() => {
        props.onPick(props.item);
      }}
    >
      <span className={styles.title}>{props.item.title}</span>
      {props.item.summary === '' ? null : (
        <span className={styles.summary}>{props.item.summary}</span>
      )}
    </Button>
  );
}
