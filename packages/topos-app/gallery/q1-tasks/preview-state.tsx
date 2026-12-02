import { Alert, Button, Empty, Skeleton } from 'antd';
import type { ReactNode } from 'react';
import type { PreviewState } from './fixtures.js';
export function PreviewContent(props: {
  state: PreviewState;
  children: ReactNode;
  empty?: string;
  retry?: () => void;
}) {
  if (props.state === 'main') {
    return <>{props.children}</>;
  }
  if (props.state === 'loading') {
    return (
      <div className="q1-state" aria-busy="true">
        <Skeleton active paragraph={{ rows: 3 }} title />
      </div>
    );
  }
  if (props.state === 'empty') {
    return (
      <div className="q1-state">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={props.empty ?? '暂无可显示的内容'}
        />
      </div>
    );
  }
  const offline = props.state === 'unconnected';
  return (
    <Alert
      showIcon
      type={offline ? 'info' : 'error'}
      title={offline ? '当前能力未连接' : '未能载入当前内容'}
      description={
        offline
          ? '请先核对连接与可用能力，再重新打开。'
          : '当前数据暂时不可用，您的输入已保留。请重试。'
      }
      action={<Button onClick={props.retry}>重试</Button>}
    />
  );
}
