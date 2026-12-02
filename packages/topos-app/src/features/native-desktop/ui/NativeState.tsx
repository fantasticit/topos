import { Button, Empty, Spin } from 'antd';

export function NativeState(props: {
  loading: boolean;
  error: string;
  retry: () => Promise<unknown>;
}) {
  if (props.loading) {
    return <Spin aria-label="正在读取" />;
  }
  return props.error ? (
    <div role="alert">
      <p>{props.error}</p>
      <Button onClick={() => void props.retry()}>重试</Button>
    </div>
  ) : null;
}
export function NativeEmpty({ description }: { description: string }) {
  return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={description} />;
}
