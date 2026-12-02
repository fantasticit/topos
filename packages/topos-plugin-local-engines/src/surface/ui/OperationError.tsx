import { Alert } from 'antd';
import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import styles from './operation-error.module.css';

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
            <WaitButton
              className={styles.feedbackAction ?? ''}
              waiting={props.busy === true}
              onClick={props.retry}
            >
              重新加载
            </WaitButton>
          ) : null}
          <ErrorDetails error={props.error} />
        </div>
      }
    />
  );
}
