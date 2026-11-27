import { useEffect, useRef, useState } from 'react';
import {
  ActionButton,
  Checkbox,
  EditorDialog,
  SelectField,
  SettingsGroup,
  SettingsRow,
  Switch,
} from '@topos/ui/v6.js';
import {
  formatBytes,
  type CleanupPlan,
  type HistoryScan,
  type StoragePort,
} from '../model/types.js';
import { CleanupReceiptPanel } from './CleanupReceiptPanel.js';
import styles from './storage.module.css';

export function HistoryMaintenanceSection({
  port,
  visible,
}: {
  port: StoragePort;
  visible: boolean;
}) {
  const [days, setDays] = useState(7);
  const [includeUnarchived, setIncludeUnarchived] = useState(false);
  const [backup, setBackup] = useState(true);
  const [scanId, setScanId] = useState<string>();
  const [scan, setScan] = useState<HistoryScan>();
  const [selection, setSelection] = useState<readonly string[]>([]);
  const [plan, setPlan] = useState<CleanupPlan | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<string>();
  const [noBackup, setNoBackup] = useState(false);
  const [unarchived, setUnarchived] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    if (!visible) {
      return;
    }
    let active = true;
    void port
      .plan()
      .then((value) => {
        if (active) {
          setPlan(value);
        }
      })
      .catch(() => {
        if (active) {
          setError('清理安排无法读取，请刷新后重试。');
        }
      });
    return () => {
      active = false;
    };
  }, [port, visible]);
  useEffect(() => {
    if (!scanId || !visible) {
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await port.scanStatus(scanId);
        if (!active) {
          return;
        }
        setScan(result);
        if (result.phase === 'scanning') {
          timer = setTimeout(() => {
            void poll();
          }, 250);
        }
      } catch {
        if (active) {
          setError('扫描连接已中断，请重新扫描。');
          setScanId(undefined);
        }
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [port, scanId, visible]);
  const invalidate = () => {
    generation.current++;
    setScan(undefined);
    setScanId(undefined);
    setSelection([]);
    setConfirmation(undefined);
  };
  const start = async () => {
    invalidate();
    setBusy(true);
    setError('');
    const current = generation.current;
    try {
      const result = await port.scan(days, includeUnarchived);
      if (current === generation.current) {
        setScanId(result.id);
      }
    } catch {
      setError('扫描未能开始，请检查后台服务连接后重试。');
    } finally {
      setBusy(false);
    }
  };
  const selected = scan?.candidates.filter((entry) => selection.includes(entry.id)) ?? [];
  const hasUnarchived = selected.some((entry) => !entry.archived);
  const pending = plan?.phase === 'queued' || plan?.phase === 'claimed';
  return (
    <SettingsGroup
      title="任务历史维护"
      id="history"
      description="先扫描，再选择。扫描不会删除文件。清理会影响基于这些历史日志计算的使用统计。"
    >
      <SettingsRow
        title="扫描任务历史"
        description="只列出超过指定闲置时间且可安全处理的历史，原文件、媒体和附件保持原位置。"
      >
        <ActionButton
          emphasis="primary"
          loading={busy}
          disabled={pending || scan?.phase === 'scanning'}
          onClick={() => {
            void start();
          }}
        >
          扫描任务历史
        </ActionButton>
      </SettingsRow>
      <SettingsRow title="未更新时间超过" description="默认只列出已经归档的任务历史。">
        <SelectField
          label="清理扫描闲置时长"
          value={days}
          disabled={pending}
          onChange={(event) => {
            invalidate();
            setDays(Number(event.target.value));
          }}
        >
          {[7, 30, 90].map((value) => (
            <option key={value} value={value}>
              {value} 天
            </option>
          ))}
        </SelectField>
      </SettingsRow>
      <SettingsRow
        title="包括未归档的旧任务"
        description="仍排除运行、等待确认、查看中和受到保护的任务。"
      >
        <Switch
          aria-label="包括未归档的旧任务"
          checked={includeUnarchived}
          disabled={pending}
          onChange={(value) => {
            invalidate();
            setIncludeUnarchived(value);
          }}
        />
      </SettingsRow>
      <SettingsRow
        title="清理前备份所选任务历史"
        description="默认开启。备份会占用额外空间，完成后的清理无法一键撤销。"
      >
        <Switch aria-label="清理前备份" checked={backup} disabled={pending} onChange={setBackup} />
      </SettingsRow>
      <div className={styles.candidates} aria-live="polite">
        {error ? <p role="alert">{error}</p> : null}
        {scan?.phase === 'scanning' ? (
          <div className={styles.actions}>
            <p>正在扫描，已检查 {scan.examined} 项。</p>
            <ActionButton
              onClick={() => {
                void port
                  .cancelScan(scan.id)
                  .then(() => port.scanStatus(scan.id))
                  .then(setScan)
                  .catch(() => setError('取消请求未确认，请刷新查看扫描状态。'));
              }}
            >
              取消扫描
            </ActionButton>
          </div>
        ) : null}
        {scan?.phase === 'cancelled' ? <p>扫描已取消，原文件保持不变。</p> : null}
        {scan?.phase === 'failed' && scan.issues.length === 0 ? (
          <p role="alert">扫描未完成，请检查文件权限后重新扫描。</p>
        ) : null}
        {scan?.issues.length ? <p role="alert">{scan.issues[0]}</p> : null}
        {scan?.phase === 'ready' && scan.candidates.length === 0 ? (
          <p>没有符合条件且可安全清理的任务历史。</p>
        ) : null}
        {scan?.candidates.length ? (
          <>
            <strong>扫描结果 · {scan.candidates.length} 项</strong>
            {scan.candidates.map((entry) => (
              <div key={entry.id} className={styles.candidate}>
                <Checkbox
                  aria-label={`选择${entry.title}`}
                  disabled={scan.phase !== 'ready' || pending}
                  checked={selection.includes(entry.id)}
                  onChange={(event) =>
                    setSelection((current) =>
                      event.target.checked
                        ? [...current, entry.id]
                        : current.filter((id) => id !== entry.id),
                    )
                  }
                />
                <div>
                  <strong>{entry.title}</strong>
                  <small>
                    {entry.workspaceName} · 最近活动：
                    {new Date(entry.lastActivity).toLocaleString()} ·{' '}
                    {entry.archived ? '已归档' : '未归档'}
                  </small>
                </div>
                <span>{formatBytes(entry.bytes)}</span>
              </div>
            ))}
            <div className={styles.actions}>
              <span>
                已选择 {selection.length} 项 ·{' '}
                {formatBytes(selected.reduce((sum, entry) => sum + entry.bytes, 0))}
              </span>
              <ActionButton
                emphasis="primary"
                disabled={selection.length === 0 || scan.phase !== 'ready' || pending}
                onClick={() => {
                  setNoBackup(false);
                  setUnarchived(false);
                  setConfirmation(crypto.randomUUID());
                }}
              >
                清理所选历史
              </ActionButton>
            </div>
          </>
        ) : null}
      </div>
      <CleanupReceiptPanel port={port} plan={plan} changed={setPlan} />
      <EditorDialog
        open={confirmation !== undefined}
        title="安排清理所选历史？"
        submitLabel="安排清理"
        danger
        disabled={(!backup && !noBackup) || (hasUnarchived && !unarchived)}
        onClose={() => setConfirmation(undefined)}
        onSubmit={async () => {
          if (!scan || !confirmation) {
            return;
          }
          setPlan(
            await port.schedule({
              scanId: scan.id,
              ids: selection,
              requestId: confirmation,
              backup,
              acknowledgeNoBackup: noBackup,
              acknowledgeUnarchived: unarchived,
            }),
          );
          setSelection([]);
        }}
      >
        <div className={styles.confirmation}>
          <p>
            已选择 {selected.length} 项任务历史，共{' '}
            {formatBytes(selected.reduce((sum, entry) => sum + entry.bytes, 0))}。
          </p>
          <div className={styles.notice}>
            <p>备份：{backup ? '清理前备份所选完整历史并校验内容' : '不创建长期备份'}</p>
            <p>执行时间：下次后台服务启动时</p>
            <p>可撤销：开始执行前可以取消安排</p>
          </div>
          {!backup ? (
            <Checkbox checked={noBackup} onChange={(event) => setNoBackup(event.target.checked)}>
              我已了解：不创建长期备份，清理完成后无法恢复这些历史。
            </Checkbox>
          ) : null}
          {hasUnarchived ? (
            <Checkbox
              checked={unarchived}
              onChange={(event) => setUnarchived(event.target.checked)}
            >
              确认清理所选未归档任务的历史。
            </Checkbox>
          ) : null}
          <p>
            不会删除工作区原文件、媒体和附件。使用统计可能减少；执行前会重新检查历史和保留状态。
          </p>
        </div>
      </EditorDialog>
    </SettingsGroup>
  );
}
