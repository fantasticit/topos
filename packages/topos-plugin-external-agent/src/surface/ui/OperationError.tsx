import { Alert, Button } from 'antd';
import styles from './monitor.module.css';

export function ErrorDetails({ error }: { error: string }) {
  return (
    <details className={styles.errorDetails}>
      <summary>错误详情</summary>
      <pre>{error.replace(/^Error:\s*/u, '')}</pre>
    </details>
  );
}

export function OperationError(props: {
  title: string;
  error: string;
  guidance: string;
  busy?: boolean;
  retry?: (() => void) | undefined;
}) {
  return (
    <Alert
      type="error"
      title={props.title}
      description={
        <div className={styles.stack}>
          <p>{props.guidance}</p>
          {props.retry ? (
            <Button
              className={styles.feedbackAction ?? ''}
              loading={props.busy ?? false}
              disabled={props.busy ?? false}
              onClick={props.retry}
            >
              重新加载
            </Button>
          ) : null}
          <ErrorDetails error={props.error} />
        </div>
      }
    />
  );
}
