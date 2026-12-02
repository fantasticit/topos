import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';

export function RunGrantButton(props: {
  readonly disabled: boolean;
  readonly loading: boolean;
  readonly granted: boolean;
  readonly onClick: () => void;
}) {
  return (
    <WaitButton
      type="default"
      disabled={props.disabled && !props.loading}
      waiting={props.loading}
      onClick={props.onClick}
    >
      {props.granted ? '已授权运行' : '授权运行'}
    </WaitButton>
  );
}
