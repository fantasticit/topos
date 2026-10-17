import { Button } from 'antd';

export function RunGrantButton(props: {
  readonly disabled: boolean;
  readonly loading: boolean;
  readonly granted: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Button type="text" disabled={props.disabled} loading={props.loading} onClick={props.onClick}>
      {props.granted ? '已授权运行' : '授权运行'}
    </Button>
  );
}
