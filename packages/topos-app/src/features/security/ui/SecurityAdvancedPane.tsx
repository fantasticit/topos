import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert, DatePicker } from 'antd';
import { Button, Switch } from '@topos/ui/controls.js';
import { Download as DownloadSimple, FolderOpen, Trash2 as Trash } from '@topos/ui/icons.js';
import { useRef, useState } from 'react';
import dayjs from 'dayjs';

import type { EffectiveApprovalSettings } from '@topos/core/protocol';

import type { SecurityPort } from '@/features/security/model/security-port.js';
import styles from '@/features/security/ui/security-center.module.css';

export function SecurityAdvancedPane(props: {
  readonly settings: EffectiveApprovalSettings;
  readonly port: SecurityPort;
  readonly onRefresh: () => Promise<void>;
}) {
  const [confirmHighRisk, setConfirmHighRisk] = useState(false);
  const [confirmExport, setConfirmExport] = useState(false);
  const [exportPath, setExportPath] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const perform = async (action: () => Promise<unknown>): Promise<boolean> => {
    if (submitting.current) {
      return false;
    }
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      return true;
    } catch (cause) {
      setError(
        `安全操作未完成：${cause instanceof Error ? cause.message : String(cause)} 请重新预览或重试。`,
      );
      return false;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  const modalPending = {
    confirmLoading: busy,
    closable: !busy,
    mask: { closable: !busy },
    keyboard: !busy,
    cancelButtonProps: { disabled: busy },
  };
  const [fromDay, setFromDay] = useState('');
  const [toDay, setToDay] = useState('');
  const lastCompleteDay = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const [purgePreview, setPurgePreview] = useState<{
    from: string;
    to: string;
    records: number;
  } | null>(null);
  const exportAudit = async (format: 'jsonl' | 'csv', confirmed = false) => {
    await perform(async () => {
      setExportPath(await props.port.exportAudit(format, confirmed));
      setConfirmExport(false);
    });
  };

  return (
    <div className={styles.stack} data-security-advanced>
      {error === '' ? null : (
        <Alert type="error" showIcon title={error} data-security-operation-error />
      )}
      <section className={styles.card}>
        <header className={styles.cardHeader}>
          <div>
            <strong>允许高风险长期授权</strong>
            <p>
              仅控制批量删除和有上限的配额越界；内核强制保护、关键运行时数据、根目录与不限定命令的规则仍不可长期放行。
            </p>
          </div>
          <Switch
            checked={props.settings.allowHighRiskPersistentGrants}
            disabled={busy}
            data-high-risk-toggle
            onChange={(enabled) => {
              if (enabled) {
                setConfirmHighRisk(true);
              } else {
                void perform(async () => {
                  await props.port.setHighRisk(false);
                  await props.onRefresh();
                });
              }
            }}
          />
        </header>
      </section>
      <Alert
        type="info"
        showIcon
        title={`安全审计默认保留 ${props.settings.auditRetentionDays} 天`}
        description="中央原始审计按 UTC 自然日分片；清理后，会话中的非敏感审批摘要继续保留。"
      />
      <section className={styles.card}>
        <header className={styles.cardHeader}>
          <strong>导出审计记录</strong>
        </header>
        <div className={styles.actions}>
          <Button
            icon={<DownloadSimple size={14} />}
            disabled={busy}
            data-export-jsonl
            onClick={() => setConfirmExport(true)}
          >
            导出 JSONL 完整原文
          </Button>
          <Button
            disabled={busy}
            data-export-csv
            icon={<DownloadSimple size={14} />}
            onClick={() => void exportAudit('csv')}
          >
            导出 CSV 摘要
          </Button>
        </div>
        {exportPath === '' ? null : (
          <div className={styles.detail} role="status">
            <p>审计文件已保存。导出副本不参与 90 天自动清理，请按需妥善保管或删除。</p>
            <code data-security-export-path>{exportPath}</code>
            <Button
              icon={<FolderOpen size={14} />}
              disabled={busy}
              data-reveal-security-exports
              onClick={() => void perform(() => props.port.revealExports())}
            >
              打开导出目录
            </Button>
          </div>
        )}
      </section>
      <section className={styles.card}>
        <header className={styles.cardHeader}>
          <div>
            <strong>清理中央原始审计</strong>
            <p>仅按完整 UTC 自然日清理。提交前会显示日期范围和记录数。</p>
          </div>
        </header>
        <div className={styles.dateRange}>
          <label>
            开始日期
            <DatePicker
              aria-label="开始日期"
              placeholder="选择日期"
              allowClear
              disabled={busy}
              format="YYYY-MM-DD"
              value={fromDay === '' ? null : dayjs(fromDay)}
              maxDate={dayjs(lastCompleteDay)}
              onChange={(value) => setFromDay(value?.format('YYYY-MM-DD') ?? '')}
            />
          </label>
          <label>
            结束日期
            <DatePicker
              aria-label="结束日期"
              placeholder="选择日期"
              allowClear
              disabled={busy}
              format="YYYY-MM-DD"
              value={toDay === '' ? null : dayjs(toDay)}
              maxDate={dayjs(lastCompleteDay)}
              onChange={(value) => setToDay(value?.format('YYYY-MM-DD') ?? '')}
            />
          </label>
          <WaitButton
            danger
            icon={<Trash size={14} />}
            disabled={
              busy || fromDay === '' || toDay === '' || fromDay > toDay || toDay > lastCompleteDay
            }
            waiting={busy}
            onClick={() =>
              void perform(async () => {
                setPurgePreview(await props.port.previewPurge(fromDay, toDay));
              })
            }
          >
            预览清理范围
          </WaitButton>
        </div>
      </section>
      <AppModal
        {...modalPending}
        open={confirmHighRisk}
        title="开启高风险长期授权？"
        okText="确认开启"
        cancelText="取消"
        onCancel={() => setConfirmHighRisk(false)}
        onOk={async () => {
          await perform(async () => {
            await props.port.setHighRisk(true, true);
            setConfirmHighRisk(false);
            await props.onRefresh();
          });
        }}
        okButtonProps={{ 'data-confirm-high-risk': true } as never}
      >
        <p>
          开启后，您可以为批量删除与配额越界创建有明确上限的长期允许规则。已有强制保护不会因此失效。
        </p>
      </AppModal>
      <AppModal
        {...modalPending}
        open={confirmExport}
        title="导出 JSONL 完整原文？"
        onCancel={() => setConfirmExport(false)}
        onOk={() => exportAudit('jsonl', true)}
      >
        {error === '' ? null : <Alert type="error" role="alert" title={error} showIcon />}
        <p>导出包含完整原始入参，可能含有敏感信息。请确认保存位置和使用范围后继续。</p>
      </AppModal>
      <AppModal
        {...modalPending}
        open={purgePreview !== null}
        title="清理中央原始审计？"
        okText="确认清理"
        okButtonProps={{ danger: true }}
        onCancel={() => setPurgePreview(null)}
        onOk={async () => {
          if (purgePreview === null) {
            return;
          }
          await perform(() =>
            props.port.purge(purgePreview.from, purgePreview.to, purgePreview.records, true),
          );
          setPurgePreview(null);
        }}
      >
        <p>
          {purgePreview === null
            ? ''
            : `${purgePreview.from} 至 ${purgePreview.to}，共 ${purgePreview.records} 条记录。此操作无法撤销。`}
        </p>
      </AppModal>
    </div>
  );
}

import { AppModal } from '@/shared/ui/AppOverlay.js';
