import { Alert, Button, Input, Modal, Switch } from 'antd';
import { Download, Trash2 } from 'lucide-react';
import { useState } from 'react';

import type { EffectiveApprovalSettings } from '@topos/core/protocol';

import type { SecurityPort } from './use-security.js';
import styles from './security-center.module.css';

function download(content: string, filename: string, mediaType: string): void {
  if (typeof URL.createObjectURL !== 'function') {
    return;
  }
  const url = URL.createObjectURL(new Blob([content], { type: mediaType }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function SecurityAdvancedPane(props: {
  readonly settings: EffectiveApprovalSettings;
  readonly port: SecurityPort;
  readonly onRefresh: () => Promise<void>;
}) {
  const [confirmHighRisk, setConfirmHighRisk] = useState(false);
  const [fromDay, setFromDay] = useState('');
  const [toDay, setToDay] = useState('');
  const [purgePreview, setPurgePreview] = useState<{
    from: string;
    to: string;
    records: number;
  } | null>(null);
  const exportAudit = async (format: 'jsonl' | 'csv') => {
    const content = await props.port.exportAudit(format);
    download(
      content,
      `topos-security-audit.${format}`,
      format === 'jsonl' ? 'application/x-ndjson' : 'text/csv',
    );
  };
  return (
    <div className={styles.stack} data-security-advanced>
      <section className={styles.card}>
        <header className={styles.cardHeader}>
          <div>
            <strong>允许高风险长期授权</strong>
            <p>
              仅控制批量删除和有上限的配额越界；内核强制保护、关键运行时数据、根目录与通配规则仍不可长期放行。
            </p>
          </div>
          <Switch
            checked={props.settings.allowHighRiskPersistentGrants}
            data-high-risk-toggle
            onChange={(enabled) => {
              if (enabled) {
                setConfirmHighRisk(true);
              } else {
                void props.port.setHighRisk(false).then(props.onRefresh);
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
          <Button icon={<Download size={14} />} onClick={() => void exportAudit('jsonl')}>
            导出 JSONL 完整原文
          </Button>
          <Button icon={<Download size={14} />} onClick={() => void exportAudit('csv')}>
            导出 CSV 摘要
          </Button>
        </div>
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
            <Input
              type="date"
              value={fromDay}
              onChange={(event) => setFromDay(event.currentTarget.value)}
            />
          </label>
          <label>
            结束日期
            <Input
              type="date"
              value={toDay}
              onChange={(event) => setToDay(event.currentTarget.value)}
            />
          </label>
          <Button
            danger
            icon={<Trash2 size={14} />}
            disabled={fromDay === '' || toDay === '' || fromDay > toDay}
            onClick={() => void props.port.previewPurge(fromDay, toDay).then(setPurgePreview)}
          >
            预览清理范围
          </Button>
        </div>
      </section>
      <Modal
        open={confirmHighRisk}
        title="开启高风险长期授权？"
        okText="确认开启"
        cancelText="取消"
        onCancel={() => setConfirmHighRisk(false)}
        onOk={async () => {
          await props.port.setHighRisk(true);
          setConfirmHighRisk(false);
          await props.onRefresh();
        }}
        okButtonProps={{ 'data-confirm-high-risk': true } as never}
      >
        <p>
          开启后，您可以为批量删除与配额越界创建有明确上限的长期允许规则。已有强制保护不会因此失效。
        </p>
      </Modal>
      <Modal
        open={purgePreview !== null}
        title="清理中央原始审计？"
        okText="确认清理"
        okButtonProps={{ danger: true }}
        onCancel={() => setPurgePreview(null)}
        onOk={async () => {
          if (purgePreview === null) {
            return;
          }
          await props.port.purge(purgePreview.from, purgePreview.to);
          setPurgePreview(null);
        }}
      >
        <p>
          {purgePreview === null
            ? ''
            : `${purgePreview.from} 至 ${purgePreview.to}，共 ${purgePreview.records} 条记录。此操作无法撤销。`}
        </p>
      </Modal>
    </div>
  );
}
