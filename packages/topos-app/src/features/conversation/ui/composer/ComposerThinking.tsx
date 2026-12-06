import { ActionButton } from '@topos/ui/v6.js';
import { Button } from '@topos/ui/controls.js';
import { Brain, Check } from '@topos/ui/icons.js';
import { DocumentOverlay } from '@topos/ui/shared/ui/DocumentOverlay.js';
import { useRef, useState, type KeyboardEvent } from 'react';
import { Tooltip } from 'antd';
import { thinkingLabel, thinkingOptions, type ThinkingConfig } from '@topos/core/thinking';

import { cx } from '@/shared/lib/cx.js';
import { useDismiss } from '@/shared/lib/use-dismiss.js';
import menu from '@/shared/ui/composer-menu.module.css';
import styles from './composer-thinking.module.css';

/** 一档思考：`value` 为 `undefined` 即「默认」。 */
export interface ThinkingChoice {
  readonly value: string | undefined;
  readonly label: string;
}

/** 模型配置给出的档位（现有档名），「默认」排第一。 */
export function thinkingChoicesOf(config: ThinkingConfig | undefined): readonly ThinkingChoice[] {
  if (config === undefined || config.kind === 'fixed') {
    return [];
  }
  return [
    { value: undefined, label: '默认' },
    ...thinkingOptions(config).map((option) => ({
      value: option.value,
      label: thinkingLabel(option),
    })),
  ];
}

/**
 * **思考档位常驻在工具条上（U12）**：模型按钮右侧一个独立小控件，显示当前档名；选「默认」时只
 * 显示图标。点开即「思考档位」各档。不支持时不摆；配置无效时沿用那句「请打开模型设置」。
 *
 * 档位从哪来由调用方给：主模型取模型配置，本机程序取程序上报的档名，控件不认识两者的区别。
 */
export function ComposerThinking(props: {
  invalid?: boolean | undefined;
  config?: ThinkingConfig | undefined;
  /** 直接给档位（本机程序上报）；给了就不读 `config`。 */
  choices?: readonly ThinkingChoice[] | undefined;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  onConfigure: () => void;
}) {
  if (props.invalid === true) {
    return <ActionButton onClick={props.onConfigure}>思考配置无效，请打开模型设置</ActionButton>;
  }
  const choices = props.choices ?? thinkingChoicesOf(props.config);
  if (choices.length === 0) {
    return null;
  }
  return <ThinkingMenu choices={choices} value={props.value} onChange={props.onChange} />;
}

function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
    return;
  }
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-thinking-option]'),
  );
  const index = rows.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLButtonElement);
  const step = event.key === 'ArrowDown' ? 1 : -1;
  const next = rows[(index + step + rows.length) % rows.length];
  event.preventDefault();
  next?.focus();
}

function ThinkingMenu(props: {
  choices: readonly ThinkingChoice[];
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
  };
  const root = useDismiss(open, close);
  const current = props.choices.find((choice) => choice.value === props.value);
  const shown = props.value === undefined ? undefined : current?.label;
  return (
    <div className={menu.wrap} ref={root}>
      <Tooltip title={open ? undefined : '思考档位'} mouseEnterDelay={0.3}>
        <Button
          ref={trigger}
          type="text"
          className={cx(menu.pill, styles.pill)}
          data-thinking-pick="true"
          data-thinking-value={props.value ?? ''}
          aria-label={shown === undefined ? '思考档位' : `思考档位：${shown}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <Brain size={14} aria-hidden="true" />
          {shown === undefined ? null : <span className={menu.label}>{shown}</span>}
        </Button>
      </Tooltip>
      <DocumentOverlay anchor={root} open={open}>
        <div
          className={cx(menu.panel, styles.panel)}
          role="menu"
          aria-label="思考档位"
          data-thinking-menu="true"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              close();
              trigger.current?.focus();
              return;
            }
            moveFocus(event);
          }}
        >
          <p className={menu.sectionLabel}>思考档位</p>
          {props.choices.map((choice) => {
            const active = choice.value === props.value;
            return (
              <Button
                key={choice.value ?? ''}
                type="text"
                block
                role="menuitemradio"
                aria-checked={active}
                autoFocus={active}
                className={cx(menu.row, active && menu.rowActive, styles.row)}
                data-thinking-option={choice.value ?? ''}
                onClick={() => {
                  props.onChange(choice.value);
                  close();
                  trigger.current?.focus();
                }}
              >
                <span className={styles.check} aria-hidden="true">
                  {active ? <Check size={14} /> : null}
                </span>
                <span>{choice.label}</span>
              </Button>
            );
          })}
        </div>
      </DocumentOverlay>
    </div>
  );
}
