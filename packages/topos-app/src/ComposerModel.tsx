import { useState } from 'react';
import { Button } from 'antd';
import { Check, ChevronDown, Pencil } from 'lucide-react';

import type { ListedModel } from './live-state.js';
import { useDismiss } from './use-dismiss.js';
import { cx } from './cx.js';
import styles from './composer-menu.module.css';

export function ComposerModel(props: {
  models: readonly ListedModel[];
  currentModelId: string | null;
  onSelect: (profileId: string) => void;
  onConfigure: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useDismiss(open, () => {
    setOpen(false);
  });
  const current = props.models.find((model) => model.id === props.currentModelId);
  return (
    <div className={styles.wrap} ref={root}>
      <Button
        type="text"
        className={styles.pill ?? ''}
        data-composer-model="true"
        data-model-id={current?.id ?? ''}
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <span className={styles.label}>{current?.displayName ?? ''}</span>
        <ChevronDown size={14} />
      </Button>
      {open ? (
        <div className={cx(styles.panel, styles.wide, styles.fromEnd)} data-model-menu="true">
          <div className={styles.list}>
            {props.models.map((model) => {
              const selected = model.id === props.currentModelId;
              return (
                <Button
                  key={model.id}
                  type="text"
                  block
                  className={cx(styles.row, selected && styles.rowActive)}
                  data-model-option={model.id}
                  data-model-current={String(selected)}
                  onClick={() => {
                    props.onSelect(model.id);
                    setOpen(false);
                  }}
                >
                  <span className={styles.name}>{model.displayName}</span>
                  {selected ? <Check size={14} className={styles.trail ?? ''} /> : null}
                </Button>
              );
            })}
          </div>
          <div className={styles.actions}>
            <Button
              type="text"
              block
              className={styles.row ?? ''}
              data-model-configure="true"
              onClick={() => {
                setOpen(false);
                props.onConfigure();
              }}
            >
              <Pencil size={14} />
              <span>配置自定义模型</span>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
