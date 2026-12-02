import { RestartReadinessNotice } from '@/shared/ui/RestartReadinessNotice.js';
import { useState } from 'react';
import { ActionButton, EditorDialog } from '@topos/ui/v6.js';
import { formatBytes, type CleanupPlan, type StoragePort } from '../model/types.js';
import styles from './storage.module.css';
const statuses: Record<CleanupPlan['phase'], string> = {
  queued: '等待后台服务重新启动',
  claimed: '正在处理清理安排',
  cancelled: '已撤销清理安排',
  completed: '清理已完成',
  partial: '部分历史已保留',
  failed: '清理未完成',
  'recovery-required': '历史恢复受阻',
};
export function CleanupReceiptPanel(props: {
  port: StoragePort;
  plan: CleanupPlan | null;
  changed(value: CleanupPlan): void;
}) {
  const [records, setRecords] = useState<readonly CleanupPlan[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className={styles.candidates}>
      {props.plan ? (
        <div role="status" className={styles.notice}>
          <strong>{statuses[props.plan.phase]}</strong>
          <p>
            {props.plan.count} 项任务历史
            {props.plan.reclaimedBytes === undefined
              ? ''
              : `；实际清理 ${formatBytes(props.plan.reclaimedBytes)}`}
          </p>
          <p>
            {props.plan.message ??
              '安排会在下次后台服务启动时重新校验并执行。仅关闭窗口或重新加载页面不会开始清理。'}
          </p>
          {props.plan.phase === 'queued' ? (
            <div className={styles.actions}>
              <span>可稍后执行；开始处理前可以撤销。</span>
              <ActionButton
                loading={busy}
                onClick={() => {
                  setBusy(true);
                  setError('');
                  void props.port
                    .cancelPlan(props.plan!.id)
                    .then(props.changed)
                    .catch(() => setError('无法撤销，请刷新后查看清理安排的最新状态。'))
                    .finally(() => setBusy(false));
                }}
              >
                撤销安排
              </ActionButton>
            </div>
          ) : null}
        </div>
      ) : null}
      <RestartReadinessNotice
        active={props.plan?.phase === 'queued'}
        read={props.port.restartReadiness}
      />
      {error ? <p role="alert">{error}</p> : null}
      <div className={styles.actions}>
        <ActionButton
          emphasis="tool"
          onClick={() => {
            void props.port
              .receipts()
              .then(setRecords)
              .catch(() => setError('清理记录无法读取，请稍后重试。'));
          }}
        >
          查看清理记录
        </ActionButton>
      </div>
      <EditorDialog
        open={records !== null}
        title="清理记录"
        onClose={() => setRecords(null)}
        submitLabel="关闭"
        onSubmit={async () => undefined}
      >
        <div className={styles.confirmation}>
          {records?.length === 0 ? (
            <p>尚无清理记录。</p>
          ) : (
            records?.map((record) => (
              <div key={record.id} className={styles.notice}>
                <strong>{statuses[record.phase]}</strong>
                <p>
                  {new Date(record.finishedAt ?? record.createdAt).toLocaleString()} ·{' '}
                  {record.count} 项
                </p>
                {record.reclaimedBytes === undefined ? null : (
                  <p>
                    实际清理：{formatBytes(record.reclaimedBytes)}
                    。此数值为逻辑文件大小，不等于系统磁盘净增加空间。
                  </p>
                )}
                <p>{record.message}</p>
                {record.outcomes?.map((item, index) => (
                  <p key={index}>
                    {item.title} · {item.workspaceName}：
                    {item.status === 'deleted' ? '已清理' : '已保留'}
                  </p>
                ))}
                <p className={styles.path}>
                  {record.backupDirectory
                    ? `备份位置：${record.backupDirectory}；按计划独立保存，人工恢复前请核对备份清单。`
                    : '本次未创建长期备份。'}
                </p>
              </div>
            ))
          )}
        </div>
      </EditorDialog>
    </div>
  );
}
