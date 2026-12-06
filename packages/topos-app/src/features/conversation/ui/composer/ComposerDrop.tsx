import { Alert } from 'antd';
import styles from './composer-drop.module.css';

/** 拖过落点时盖在整张输入卡片上的那层（U09 · T063）。读屏不需要它：松手前没有可操作的东西。 */
export function ComposerDropOverlay(props: { readonly dragging: boolean }) {
  if (!props.dragging) {
    return null;
  }
  return (
    <div className={styles.overlay} data-composer-drop="true" aria-hidden="true">
      <span className={styles.glyph}>⇩</span>
      <span>松开以添加为附件</span>
    </div>
  );
}

/** 拖进了文件夹（U09 · T064 / T065）。读完可关；不随下一次成功自动收走。 */
export function FolderRefusal(props: { readonly shown: boolean; readonly onDismiss: () => void }) {
  if (!props.shown) {
    return null;
  }
  return (
    <Alert
      type="warning"
      showIcon
      closable
      data-attach-refused="folder"
      title="暂不支持添加文件夹"
      description="请打开文件夹后选择其中的文件，或输入 @ 引用工作区中的文件。"
      onClose={props.onDismiss}
    />
  );
}
