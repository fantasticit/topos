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
 *
 * 团队与转录里的 `team_start` 同色同图标（`agent-identity.ts` 的 TOOL_IDENTITY）：
 * 「带上这个团队」与「转录里那一行召集」是同一件事的两个面，两处不同色，色调就
 * 从索引退化成噪音。
 */
function pickIdentity(kind: SlashPickKind, id: string): AgentIdentity {
  if (kind === 'expert') {
    return expertIdentityOf(id);
  }
  if (kind === 'team' || kind === 'summon-team') {
    return { label: id, tone: 'teal', icon: 'users-round' };
  }
  /*
   * **召唤得动的专家没有头像**（D3 那条文件服务推后了），落回既有那套「按名字哈希
   * 取色 + 图标」。一个专家因为没有头像就整行不渲染，是把装饰当成了必需。
   */
  if (kind === 'summon-expert') {
    return { label: id, tone: toneOfName(id), icon: 'bot' };
  }
  return { label: id, tone: toneOfName(id), icon: 'puzzle' };
}

/**
 * 分区顺序**必须与 `slashPicks` 拼清单的顺序一致**：这里按 kind 分组渲染，而高亮
 * 下标来自那个拍平的数组，两边顺序一旦错开，上下键就会跳着走。
 */
const SECTIONS: readonly { kind: SlashPickKind; name: string }[] = [
  { kind: 'skill', name: 'skills' },
  { kind: 'summon-expert', name: 'summon-experts' },
  { kind: 'summon-team', name: 'summon-teams' },
  { kind: 'expert', name: 'experts' },
  { kind: 'team', name: 'teams' },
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
