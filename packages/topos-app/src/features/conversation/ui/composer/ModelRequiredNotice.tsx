import { Button } from 'antd';
import { Info } from '@topos/ui/icons.js';
import styles from './model-required-notice.module.css';

export function ModelRequiredNotice({
  required,
  attempted = true,
  configured,
  onConfigure,
}: {
  required: boolean;
  attempted?: boolean;
  configured: boolean;
  onConfigure(): void;
}) {
  if (!required || !attempted) {
    return null;
  }
  return (
    <div className={styles.notice} role="status" data-model-required>
      <Info size={14} aria-hidden />
      <span>{configured ? '当前模型不可用，请选择可用模型后发送。' : '选择模型后即可发送。'}</span>
      <Button type="link" size="small" onClick={onConfigure}>
        配置模型
      </Button>
    </div>
  );
}
