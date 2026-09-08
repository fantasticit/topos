import { cx } from '@topos/ui/shared/lib/cx.js';
import styles from './automation-editor.module.css';

export const SAVE_BLOCKED =
  '上方仍有需要修正的内容，因此暂时无法保存。请按各字段旁的提示修改后重试。';

export function AutomationSaveReceipt(props: { saved: boolean; error: string; blocked?: boolean }) {
  if (props.error !== '') {
    return (
      <p className={cx(styles.saveFailed)} data-automation-save-error="true" role="alert">
        {props.error}
        <br />
        您填写的内容仍保留在本页，请按上述说明修改后重新保存。
      </p>
    );
  }
  if (props.blocked === true) {
    return (
      <p className={cx(styles.issue)} data-automation-save-blocked="true" role="status">
        {SAVE_BLOCKED}
      </p>
    );
  }
  if (!props.saved) {
    return null;
  }
  return (
    <p className={cx(styles.saved)} data-automation-saved="true" role="status">
      配置已保存。您可以继续修改这条定时任务，或返回列表查看全部定时任务。
    </p>
  );
}
