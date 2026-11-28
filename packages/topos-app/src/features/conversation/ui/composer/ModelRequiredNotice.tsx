import { Button } from 'antd';
import styles from './model-required-notice.module.css';

export function ModelRequiredNotice({
  required,
  configured,
  onConfigure,
}: {
  required: boolean;
  configured: boolean;
  onConfigure(): void;
}) {
  if (!required) {
    return null;
  }
  return (
    <div className={styles.notice} role="status" data-model-required>
      <span>{configured ? '当前模型不可用 ·' : '尚未配置模型 ·'}</span>
      <Button type="link" size="small" onClick={onConfigure}>
        配置模型
      </Button>
    </div>
  );
}
