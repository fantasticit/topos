import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { useEffect, useRef, useState } from 'react';
import { ActionButton, Checkbox, SelectField } from '@topos/ui/v6.js';
import type { SessionReplay } from '@topos/core/observability';
import { useSystemSettings } from '../application/system-context.js';
import { useSystemResource } from '../application/use-system-resource.js';
import type { DiagnosticPreview, DownloadSnapshot } from '../model/system-types.js';
import { Notice, ResourceState, SystemDialog } from './SystemPrimitives.js';
import styles from './system-settings.module.css';
import { taskKey } from '../model/system-page.js';

export function DiagnosticsExportDialog({ onClose }: { onClose(): void }) {
  const { port, tasks } = useSystemSettings();
  const sources = useSystemResource<{ key: string; title: string }[]>('diagnostics.sources');
  const [recent, setRecent] = useState(false);
  const [taskIndex, setTaskIndex] = useState('');
  const [runId, setRunId] = useState('');
  const [keys, setKeys] = useState<string[]>([]);
  const [preview, setPreview] = useState<DiagnosticPreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [downloaded, setDownloaded] = useState(false);
  const [upload, setUpload] = useState(false);
  const current = useRef<DiagnosticPreview | undefined>(undefined);
  const generation = useRef(0);
  const task = tasks.find((one) => taskKey(one) === taskIndex);
  const replay = useSystemResource<{ replay: SessionReplay }>(
    'session.replay',
    task ? { workspaceId: task.workspaceId, sessionId: task.sessionId } : {},
    task !== undefined,
  );
  useEffect(() => {
    generation.current += 1;
    setBusy(false);
    setPreview(undefined);
    return () => {
      generation.current += 1;
      if (current.current) {
        void port
          ?.request('diagnostics.discard', { snapshotId: current.current.snapshotId })
          .catch(() => undefined);
      }
      current.current = undefined;
    };
  }, [port]);
  const reset = () => {
    if (current.current) {
      void port
        ?.request('diagnostics.discard', { snapshotId: current.current.snapshotId })
        .catch(() => undefined);
    }
    current.current = undefined;
    setPreview(undefined);
    setDownloaded(false);
    setError('');
  };
  const prepare = async () => {
    if (!port) {
      setError('后台服务未连接。恢复连接后可准备报告。');
      return;
    }
    setBusy(true);
    setError('');
    const id = ++generation.current;
    try {
      const next = await port.request<DiagnosticPreview>('diagnostics.prepare', {
        includeRecentErrors: recent,
        contributionKeys: keys,
        ...(task && runId
          ? { run: { workspaceId: task.workspaceId, sessionId: task.sessionId, runId } }
          : {}),
      });
      if (id === generation.current) {
        current.current = next;
        setPreview(next);
      } else {
        await port.request('diagnostics.discard', { snapshotId: next.snapshotId });
      }
    } catch {
      if (id === generation.current) {
        setError('报告准备未完成。请缩小范围或恢复连接后重试。');
      }
    } finally {
      if (id === generation.current) {
        setBusy(false);
      }
    }
  };
  const download = async () => {
    if (!port || !preview) {
      return;
    }
    if (Date.now() >= preview.expiresAt) {
      reset();
      setError('预览已过期，请重新准备报告。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const frozen = await port.request<DownloadSnapshot>('diagnostics.export-preview', {
        snapshotId: preview.snapshotId,
        sha256: preview.sha256,
      });
      await port.download(frozen);
      setDownloaded(true);
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) {
        setError('本地导出未完成。请重新核对预览后重试。');
      }
    } finally {
      setBusy(false);
    }
  };
  if (upload) {
    return (
      <SystemDialog
        title="诊断上传未连接"
        onClose={onClose}
        actions={<BackButton onClick={() => setUpload(false)}>返回本地导出</BackButton>}
      >
        <Notice>当前未连接诊断服务，没有上传内容，也没有诊断编号。你可以将报告保存在本机。</Notice>
      </SystemDialog>
    );
  }
  return (
    <SystemDialog
      title={preview ? '诊断报告预览' : '准备诊断报告'}
      onClose={onClose}
      busy={busy}
      actions={
        preview ? (
          <ActionButton emphasis="primary" loading={busy} onClick={() => void download()}>
            导出JSON
          </ActionButton>
        ) : (
          <ActionButton
            emphasis="primary"
            loading={busy}
            disabled={!port || (taskIndex !== '' && (!task || !runId || replay.loading))}
            onClick={() => void prepare()}
          >
            准备预览
          </ActionButton>
        )
      }
    >
      <ResourceState
        loading={sources.loading}
        error={sources.error}
        retry={() => void sources.reload()}
      />
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      {preview ? (
        <>
          <p className={styles.hint}>{preview.bytes.toLocaleString()} 字节 · 本次预览有效10分钟</p>
          {preview.payload.issues.length ? (
            <Notice>部分来源不可用或已超出收集上限；以下报告明确保留了缺项说明。</Notice>
          ) : null}
          <pre className={styles.code} data-selectable>
            {JSON.stringify(preview.payload, null, 2)}
          </pre>
          {downloaded ? (
            <p role="status">导出操作已完成。请在所选保存位置或浏览器下载列表中核对文件。</p>
          ) : null}
          <div className={styles.actions}>
            <ActionButton disabled={busy} onClick={reset}>
              重新选择范围
            </ActionButton>
            <ActionButton disabled={busy} onClick={() => setUpload(true)}>
              诊断上传说明
            </ActionButton>
          </div>
        </>
      ) : (
        <fieldset className={styles.checks} disabled={busy}>
          <Checkbox checked disabled>
            应用版本与平台摘要
          </Checkbox>
          <Checkbox checked={recent} onChange={(event) => setRecent(event.target.checked)}>
            最近安全错误摘要
          </Checkbox>
          <SelectField
            label="任务执行记录"
            value={taskIndex}
            onChange={(event) => {
              setTaskIndex(event.target.value);
              setRunId('');
            }}
          >
            <option value="">不包含任务记录</option>
            {taskIndex && !task ? (
              <option value={taskIndex} disabled>
                所选任务已不可用
              </option>
            ) : null}
            {tasks.map((one) => (
              <option key={taskKey(one)} value={taskKey(one)}>
                {one.title || '未命名任务'}
              </option>
            ))}
          </SelectField>
          {task ? (
            <>
              <ResourceState {...replay} retry={() => void replay.reload()} />
              <SelectField
                label="运行"
                value={runId}
                onChange={(event) => setRunId(event.target.value)}
              >
                <option value="">选择一次运行</option>
                {replay.data?.replay.runs.map((one, index) => (
                  <option key={one.runId} value={one.runId}>
                    第 {index + 1} 次运行
                  </option>
                ))}
              </SelectField>
            </>
          ) : null}
          {sources.data?.map((one) => (
            <Checkbox
              key={one.key}
              checked={keys.includes(one.key)}
              onChange={(event) =>
                setKeys((old) =>
                  event.target.checked ? [...old, one.key] : old.filter((key) => key !== one.key),
                )
              }
            >
              {one.title}
            </Checkbox>
          ))}
          <Notice>
            只收集所选范围的安全元数据，不包含提示词、对话正文、文件内容或凭据。未选择的来源不会自动收集。
          </Notice>
        </fieldset>
      )}
    </SystemDialog>
  );
}
