import { Button } from '@topos/ui/controls.js';
import { Check, ChevronDown } from '@topos/ui/icons.js';
import type { ComposerSendShortcut } from '@topos/ui/composer-shortcut.js';
import { DocumentOverlay } from '@topos/ui/shared/ui/DocumentOverlay.js';
import { Tooltip } from 'antd';
import { useState, type KeyboardEvent, type ReactNode } from 'react';

import {
  defaultDelivery,
  type ComposerDelivery,
} from '@/features/conversation/model/composer/composer-delivery.js';
import { cx } from '@/shared/lib/cx.js';
import { useDismiss } from '@/shared/lib/use-dismiss.js';
import menu from '@/shared/ui/composer-menu.module.css';
import styles from './composer-delivery.module.css';

/** 发送键的读法，与发送钮提示同一套（`ComposerSendButton`）。 */
function keysOf(shortcut: ComposerSendShortcut): string {
  return shortcut === 'enter' ? 'Enter' : 'Ctrl / ⌘ + Enter';
}

/**
 * **发送方式菜单（U08）**：运行中且有草稿时摆在发送钮旁，选插话或排队并当场送出。
 *
 * 默认那一项打勾并标发送键，另一项标 `⌥` 加发送键；这一轮不收插话时「插话」置灰并说明原因，
 * 排队成为默认。`↑` `↓` 在可选项间移动，`Enter` 送出，`Esc` 关闭并把焦点还给输入框。
 */
export function ComposerDeliveryMenu(props: DeliveryMenuProps & { readonly offered: boolean }) {
  return props.offered ? <DeliveryMenu {...props} /> : null;
}

interface DeliveryMenuProps {
  readonly steerable: boolean;
  readonly sendShortcut: ComposerSendShortcut;
  readonly onPick: (delivery: ComposerDelivery) => void;
  readonly onReturnFocus: () => void;
}

function DeliveryMenu(props: DeliveryMenuProps) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
  };
  const root = useDismiss(open, close);
  const fallback = defaultDelivery(props.steerable);
  const keys = keysOf(props.sendShortcut);
  const hintOf = (delivery: ComposerDelivery) => (delivery === fallback ? keys : `⌥ ${keys}`);
  const pick = (delivery: ComposerDelivery) => {
    close();
    props.onPick(delivery);
  };
  return (
    <div className={menu.wrap} ref={root}>
      <Tooltip title={open ? undefined : '选择发送方式'} mouseEnterDelay={0.3}>
        <Button
          type="text"
          shape="circle"
          className={styles.trigger ?? ''}
          data-composer-delivery="trigger"
          aria-label="选择发送方式"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </Tooltip>
      <DocumentOverlay anchor={root} open={open}>
        <div
          className={cx(menu.panel, menu.fromEnd, styles.panel)}
          role="menu"
          aria-label="选择发送方式"
          data-composer-delivery="menu"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              close();
              props.onReturnFocus();
              return;
            }
            moveFocus(event);
          }}
        >
          <DeliveryRow
            delivery="steer"
            chosen={fallback === 'steer'}
            disabled={!props.steerable}
            name="插话"
            summary={props.steerable ? '当前步骤结束后并入本轮，不中断执行' : '当前模型不支持插话'}
            hint={props.steerable ? hintOf('steer') : undefined}
            onPick={pick}
          />
          <DeliveryRow
            delivery="queue"
            chosen={fallback === 'queue'}
            disabled={false}
            name="排队"
            summary={props.steerable ? '本轮结束后再发送' : undefined}
            hint={hintOf('queue')}
            onPick={pick}
          />
        </div>
      </DocumentOverlay>
    </div>
  );
}

function DeliveryRow(props: {
  readonly delivery: ComposerDelivery;
  readonly chosen: boolean;
  readonly disabled: boolean;
  readonly name: string;
  readonly summary: string | undefined;
  readonly hint: string | undefined;
  readonly onPick: (delivery: ComposerDelivery) => void;
}): ReactNode {
  return (
    <Button
      type="text"
      block
      role="menuitem"
      autoFocus={props.chosen}
      disabled={props.disabled}
      className={cx(menu.row, props.chosen && menu.rowActive, styles.row)}
      data-composer-delivery-option={props.delivery}
      data-default={props.chosen ? 'true' : undefined}
      aria-keyshortcuts={props.hint === undefined ? undefined : ariaKeysOf(props.hint)}
      onClick={() => {
        props.onPick(props.delivery);
      }}
    >
      <span className={styles.check} aria-hidden="true">
        {props.chosen ? <Check size={14} /> : null}
      </span>
      <span className={menu.copy}>
        <span className={menu.name}>{props.name}</span>
        {props.summary === undefined ? null : (
          <span className={styles.summary}>{props.summary}</span>
        )}
      </span>
      {props.hint === undefined ? null : (
        <kbd className={cx(menu.trail, styles.key)}>{props.hint}</kbd>
      )}
    </Button>
  );
}

function ariaKeysOf(hint: string): string {
  const alt = hint.startsWith('⌥') ? 'Alt+' : '';
  return hint.includes('Ctrl') ? `${alt}Control+Enter ${alt}Meta+Enter` : `${alt}Enter`;
}

function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
    return;
  }
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      'button[data-composer-delivery-option]:not([disabled])',
    ),
  );
  const index = rows.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLButtonElement);
  const step = event.key === 'ArrowDown' ? 1 : -1;
  const next = rows[(index + step + rows.length) % rows.length];
  event.preventDefault();
  next?.focus();
}
