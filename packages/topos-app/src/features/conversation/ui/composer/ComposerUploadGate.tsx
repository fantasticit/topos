import { Button } from '@topos/ui/controls.js';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { FailedUpload } from './use-attachment-uploads.js';
import styles from './composer-upload-gate.module.css';

/**
 * **上传期间也能发送（U14）。**
 *
 * 上传中点发送不再被拦：消息先进「等待附件」，附件全部就绪即投递；这段时间草稿只读，
 * 「取消」撤回这次发送、恢复可编辑，上传照常继续。有附件没传上时消息不发，说一句
 * （T091），等用户重试或移除。
 */
export interface UploadSendGate {
  /** 已点发送、在等附件。 */
  readonly waiting: boolean;
  /** 有附件没传上，这次发送被拦下。 */
  readonly blocked: boolean;
  /** 提交那一下先问它：返回 true 即这次先不发。 */
  readonly hold: () => boolean;
  readonly cancel: () => void;
}

export function useUploadSendGate(options: {
  readonly uploading: number;
  readonly failed: number;
  readonly submit: () => void;
}): UploadSendGate {
  const [waiting, setWaiting] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const submit = useRef(options.submit);
  submit.current = options.submit;
  const { uploading, failed } = options;
  useEffect(() => {
    if (failed === 0) {
      setBlocked(false);
    }
  }, [failed]);
  useEffect(() => {
    if (!waiting) {
      return;
    }
    // 等待中有一份失败：消息不发，交还给用户处理那一份。
    if (failed > 0) {
      setWaiting(false);
      setBlocked(true);
      return;
    }
    if (uploading === 0) {
      setWaiting(false);
      submit.current();
    }
  }, [waiting, uploading, failed]);
  return {
    waiting,
    blocked,
    hold: () => {
      if (failed > 0) {
        setBlocked(true);
        return true;
      }
      if (uploading > 0) {
        setWaiting(true);
        return true;
      }
      return false;
    },
    cancel: () => setWaiting(false),
  };
}

/** 发送钮那一格：在等附件时换成状态与「取消」。 */
export function SendOrWait(props: { readonly gate: UploadSendGate; readonly children: ReactNode }) {
  if (!props.gate.waiting) {
    return <>{props.children}</>;
  }
  return (
    <span className={styles.waiting} data-composer-send-waiting="true">
      <span role="status" className={styles.status}>
        附件上传完成后发送
      </span>
      <Button type="text" size="small" onClick={props.gate.cancel}>
        取消
      </Button>
    </span>
  );
}

/** 没传上的那几份留在附件区：失败形状 + 文字，可重试、可移除；原因悬停或聚焦时显示。 */
export function FailedUploads(props: {
  readonly failures: readonly FailedUpload[];
  readonly blocked: boolean;
}) {
  if (props.failures.length === 0) {
    return null;
  }
  return (
    <div className={styles.failures}>
      <ul className={styles.list} aria-label="附件">
        {props.failures.map((failure) => (
          <li key={failure.id} className={styles.failure} data-upload-failed={failure.name}>
            <span
              className={styles.chip}
              tabIndex={failure.reason === undefined ? undefined : 0}
              title={failure.reason}
            >
              <span className={styles.mark} aria-hidden="true">
                !
              </span>
              <span className={styles.name}>{failure.name}</span>
              <span> · 上传失败</span>
            </span>
            <Button type="text" size="small" onClick={failure.retry}>
              重试
            </Button>
            <Button type="text" size="small" onClick={failure.remove}>
              移除
            </Button>
          </li>
        ))}
      </ul>
      {props.blocked ? (
        <p role="alert" className={styles.blocked} data-upload-blocked="true">
          附件上传失败，消息未发送。请重试上传，或移除该附件后再发送。
        </p>
      ) : null}
    </div>
  );
}
