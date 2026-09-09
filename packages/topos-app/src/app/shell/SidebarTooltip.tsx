import { Tooltip } from 'antd';
import type { ReactElement } from 'react';

export function SidebarTooltip(props: {
  readonly active: boolean;
  readonly title: string;
  readonly children: ReactElement;
}) {
  return (
    <Tooltip title={props.active ? props.title : undefined} placement="right" mouseEnterDelay={0}>
      {props.children}
    </Tooltip>
  );
}
