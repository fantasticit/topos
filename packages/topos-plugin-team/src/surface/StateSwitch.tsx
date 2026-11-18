import { Switch } from '@topos/ui/controls.js';
import { Check, X } from '@phosphor-icons/react';

import styles from './collaboration-pane.module.css';

export function StateSwitch(props: {
  readonly checked: boolean;
  readonly label: string;
  readonly onChange: (checked: boolean) => void;
}) {
  const state = props.checked ? '已开启' : '已关闭';
  return (
    <span className={styles.stateSwitch} data-state={props.checked ? 'on' : 'off'}>
      <Switch
        className={styles.stateSwitchControl ?? ''}
        data-state={props.checked ? 'on' : 'off'}
        aria-label={`${props.label}，${state}`}
        checked={props.checked}
        checkedChildren={<Check size={12} aria-hidden="true" />}
        unCheckedChildren={<X size={12} aria-hidden="true" />}
        onChange={props.onChange}
      />
      <span aria-hidden="true">{state}</span>
    </span>
  );
}
