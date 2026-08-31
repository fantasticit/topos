import { useEffect, useRef } from 'react';
import { Button } from 'antd';

import { AgentIcon } from './AgentIcon.js';
import type { UiServicesFactory } from '@topos/ui-extension';
import { PluginMountPoint } from './ui-extensions.js';
import { revealInView, type SlashPick } from './slash-picker.js';
import { cx } from './cx.js';
import styles from './slash-picker.module.css';

function sectionOf(item: SlashPick): string {
  return item.extension?.source.id ?? 'commands';
}

export function SlashPicker(props: {
  items: readonly SlashPick[];
  services?: UiServicesFactory | undefined;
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
      {[...new Set(props.items.map(sectionOf))].map((section) => {
        const rows = props.items
          .map((item, index) => ({ item, index }))
          .filter((row) => sectionOf(row.item) === section);
        if (rows.length === 0) {
          return null;
        }
        return (
          <div key={section} className={styles.section} data-slash-section={section}>
            {rows.map(({ item, index }) => (
              <SlashRow
                key={`${item.kind}:${item.id}`}
                services={props.services}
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
  services?: UiServicesFactory | undefined;
  index: number;
  active: boolean;
  onHover: (index: number) => void;
  onPick: (item: SlashPick) => void;
}) {
  const extension = props.item.extension;
  const mountIcon = extension?.command.mountIcon ?? extension?.source.mountIcon;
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
      data-plugin-owner={extension?.source.owner}
      data-command-id={extension?.command.id}
      icon={
        <span className={styles.icon} aria-hidden="true">
          {mountIcon === undefined || extension === undefined ? (
            <AgentIcon icon={props.item.kind === 'command' ? 'terminal' : 'puzzle'} size={14} />
          ) : (
            <PluginMountPoint
              inline
              contribution={{ owner: extension.source.owner, id: extension.id, mount: mountIcon }}
              services={props.services}
            />
          )}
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
