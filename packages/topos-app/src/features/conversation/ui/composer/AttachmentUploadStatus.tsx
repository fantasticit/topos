import { Button, Progress } from '@topos/ui/controls.js';
import { humanBytes } from '@topos/ui/shared/lib/human-bytes.js';
import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import type { AttachmentUpload } from './use-attachment-uploads.js';
import styles from './app-composer.module.css';

const phaseNames = {
  copying: '正在复制',
  uploading: '正在上传',
  cancelling: '正在取消',
  committing: '正在保存',
} as const;

export function AttachmentUploadStatus(props: { readonly uploads: readonly AttachmentUpload[] }) {
  if (props.uploads.length === 0) {
    return null;
  }
  return (
    <div className={styles.uploadStatus}>
      {props.uploads.map((upload) => (
        <UploadRow upload={upload} key={upload.id} />
      ))}
    </div>
  );
}

function UploadRow({ upload }: { readonly upload: AttachmentUpload }) {
  const visible = useWaitIndicator(true, undefined, 0);
  if (!visible) {
    return null;
  }
  const percent =
    upload.total === undefined || upload.total === 0
      ? undefined
      : Math.floor((upload.confirmed / upload.total) * 100);
  return (
    <div className={styles.uploading} data-attachment-uploading="">
      <div role="status">
        {phaseNames[upload.phase]}「{upload.name}」
      </div>
      {percent === undefined ? null : (
        <Progress
          size="small"
          percent={percent}
          strokeColor="hsl(var(--brand))"
          aria-label={upload.name}
          format={() => `${humanBytes(upload.confirmed)} / ${humanBytes(upload.total)}`}
        />
      )}
      {upload.phase === 'uploading' && percent !== undefined && percent < 100 ? (
        <span className={styles.uploadEstimate}>
          {upload.secondsLeft === undefined ? '正在估算剩余时间' : `约剩 ${upload.secondsLeft} 秒`}
        </span>
      ) : null}
      {upload.cancel === undefined ? null : (
        <Button type="link" size="small" onClick={upload.cancel}>
          取消
        </Button>
      )}
    </div>
  );
}
