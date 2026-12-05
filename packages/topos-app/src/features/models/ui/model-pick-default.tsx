import { Select } from 'antd';
import { Button } from '@topos/ui/controls.js';
import type { CatalogCandidate } from '@/platform/host/contracts/model-listings.js';
import styles from './model-center.module.css';

export function DefaultSummary(props: {
  requiresDefault: boolean;
  currentModelName: string | undefined;
  selectedCount: number;
  changing: boolean;
  choices: readonly CatalogCandidate[];
  defaultId: string | undefined;
  onChange: (id: string) => void;
  onChanging: () => void;
}) {
  const count = `待添加 ${props.selectedCount} 个模型`;
  if (props.requiresDefault || props.changing) {
    return (
      <>
        <span>{count}，默认对话模型</span>
        <Select
          size="small"
          aria-label="默认对话模型"
          data-model-default-select="true"
          className={styles.defaultSelect ?? ''}
          placeholder={props.choices.length === 0 ? '请先勾选对话模型' : '请选择'}
          disabled={props.choices.length === 0}
          value={props.defaultId ?? null}
          options={props.choices.map((one) => ({
            value: one.id,
            label: one.displayName ?? one.id,
          }))}
          onChange={props.onChange}
        />
      </>
    );
  }
  return (
    <>
      <span>
        {count}，默认对话模型：{props.currentModelName}
      </span>
      <Button type="link" size="small" data-model-default-change="true" onClick={props.onChanging}>
        更改
      </Button>
    </>
  );
}
