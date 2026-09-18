import { Button, message } from 'antd';
import { Archive } from '@phosphor-icons/react';

import styles from '@/features/archived/ui/archived-tasks.module.css';

/**
 * 归档那一刻的提示条。
 *
 * 归档页的入口只有「设置 → 已归档任务」一处，藏得深，所以这条提示要**点名去处**：
 * 不写清楚的话，用户点完归档只知道那条任务不见了。撤销就在手边，因为归档最常见的
 * 误触发生在按下去的三秒之内。
 */
export function ArchivedToast(props: {
  readonly onUndo: () => void;
  readonly onClose: () => void;
}) {
  return (
    <span className={styles.toast} data-archived-toast="true">
      <Archive size={14} aria-hidden />
      <span>已归档，可在「设置 → 已归档任务」中恢复</span>
      <Button
        type="link"
        size="small"
        className={styles.undo ?? ''}
        htmlType="button"
        aria-label="撤销归档"
        onClick={() => {
          props.onClose();
          props.onUndo();
        }}
      >
        撤销
      </Button>
    </span>
  );
}

/** 弹一次上面那条提示。停留六秒：够读完一句话并按下撤销，又不至于压着界面不走。 */
export function notifyArchived(onUndo: () => void): void {
  const key = `archived-${String(Date.now())}`;
  void message.open({
    key,
    icon: null,
    duration: 6,
    content: (
      <ArchivedToast
        onUndo={onUndo}
        onClose={() => {
          message.destroy(key);
        }}
      />
    ),
  });
}
