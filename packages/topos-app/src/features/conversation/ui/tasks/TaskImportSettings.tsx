import { BRAND_NAME } from '@/shared/lib/brand.js';
import { JsonFileInput } from '@/shared/ui/JsonFileInput.js';
import { useEffect, useRef, useState } from 'react';
import {
  ActionButton,
  Checkbox,
  EditorDialog,
  SelectField,
  SettingsGroup,
  SettingsRow,
} from '@topos/ui/v6.js';
import { taskCall, taskError, useTaskRuntime } from './TaskRuntime.js';
import styles from './task-pages.module.css';

interface Preview {
  previewId: string;
  targetWorkspaceId: string;
  tasks: {
    key: string;
    title?: string;
    messageCount: number;
    evidenceCount: number;
    missingAttachmentCount: number;
  }[];
}
interface Job {
  status: string;
  items: { key: string; title?: string; targetSessionId: string; state: string; error?: string }[];
  targetWorkspaceId: string;
}

export function TaskImportSettings() {
  const runtime = useTaskRuntime();
  const [target, setTarget] = useState(runtime.workspaceId);
  const [preview, setPreview] = useState<Preview>();
  const [selected, setSelected] = useState<string[]>([]);
  const [job, setJob] = useState<Job>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [recoveryInfo, setRecoveryInfo] = useState('');
  const request = useRef('');
  const fileInput = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  useEffect(() => {
    generation.current += 1;
    setPreview(undefined);
    setTarget(runtime.workspaceId);
    setBusy(false);
    setError('');
    setJob(undefined);
    request.current = '';
    setRecoveryInfo('');
  }, [runtime.workspaceId]);
  const choose = async (file: File | undefined) => {
    if (file === undefined) {
      return;
    }
    const epoch = ++generation.current;
    request.current = '';
    setRecoveryInfo('');
    setBusy(true);
    setError('');
    setJob(undefined);
    try {
      if (file.size > 32 * 1024 * 1024) {
        throw new Error('任务文件超过32 MiB。请减少导出任务或附件后重试。');
      }
      const result = (await taskCall(runtime, 'task-import.preview', {
        content: await file.text(),
        workspaceId: target,
      })) as Preview;
      if (epoch !== generation.current) {
        return;
      }
      request.current = crypto.randomUUID();
      setPreview(result);
      setSelected(
        result.tasks.filter((item) => item.missingAttachmentCount === 0).map((item) => item.key),
      );
    } catch (reason) {
      if (epoch === generation.current) {
        setError(taskError(reason));
      }
    } finally {
      if (epoch === generation.current) {
        setBusy(false);
      }
    }
  };
  const commit = async () => {
    if (preview === undefined || preview.targetWorkspaceId !== target) {
      throw new Error('目标工作区已改变。请重新选择文件。');
    }
    const epoch = generation.current;
    setBusy(true);
    setError('');
    try {
      const result = (await taskCall(runtime, 'task-import.commit', {
        previewId: preview.previewId,
        workspaceId: target,
        keys: selected,
        requestId: request.current,
      })) as Job;
      if (epoch === generation.current) {
        setJob(result);
      }
      await runtime.refresh();
    } catch (reason) {
      if (epoch === generation.current) {
        setError(taskError(reason));
      }
      throw reason;
    } finally {
      if (epoch === generation.current) {
        setBusy(false);
      }
    }
  };
  const recover = async () => {
    const epoch = generation.current;
    setBusy(true);
    setError('');
    try {
      const results = (await taskCall(runtime, 'task-import.recover')) as Job[];
      if (epoch !== generation.current) {
        return;
      }
      const result = results.filter((one) => one.targetWorkspaceId === target).at(-1);
      setJob(result);
      setRecoveryInfo(
        result === undefined
          ? '所选工作区没有可恢复的导入记录。可以选择新的任务文件。'
          : '已读取导入记录，请查看逐项结果。',
      );
      await runtime.refresh();
    } catch (reason) {
      if (epoch === generation.current) {
        setError(taskError(reason));
      }
    } finally {
      if (epoch === generation.current) {
        setBusy(false);
      }
    }
  };
  return (
    <div className={styles.page}>
      <SettingsGroup
        title="导入来源"
        description={`检查${BRAND_NAME}任务文件后，在所选工作区创建独立副本。`}
      >
        <SettingsRow title="目标工作区">
          <SelectField
            label="导入到工作区"
            value={target}
            disabled={busy}
            onChange={(event) => {
              generation.current += 1;
              setTarget(event.target.value);
              setPreview(undefined);
            }}
          >
            <option value="">请选择工作区</option>
            {runtime.workspaces.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </SelectField>
        </SettingsRow>
        <SettingsRow
          title="选择任务文件"
          description={`仅接受${BRAND_NAME}导出的版本化 JSON；原始任务不会被覆盖。`}
        >
          <div className={styles.filePicker} ref={fileInput}>
            <JsonFileInput
              scopeKey={`${runtime.workspaceId}:${target}`}
              className={styles.fileInput}
              label={`选择${BRAND_NAME}任务文件`}
              disabled={busy || target === '' || runtime.bridge === undefined}
              onFile={(file) => void choose(file)}
              onError={(reason) => setError(taskError(reason))}
            />
            <ActionButton
              className={styles.fallbackFileButton ?? ''}
              disabled={busy || target === '' || runtime.bridge === undefined}
              onClick={() =>
                fileInput.current?.querySelector<HTMLInputElement>('input[type="file"]')?.click()
              }
            >
              选择文件
            </ActionButton>
          </div>
        </SettingsRow>
      </SettingsGroup>
      {runtime.bridge === undefined ? (
        <p role="status">后台服务尚未连接。恢复连接后可选择文件。</p>
      ) : null}
      {busy ? (
        <div role="status" className={styles.actions}>
          正在检查或导入任务…
          <ActionButton
            onClick={() => {
              if (request.current === '') {
                generation.current += 1;
                setBusy(false);
                return;
              }
              void taskCall(runtime, 'task-import.cancel', { requestId: request.current }).catch(
                (reason) => setError(taskError(reason)),
              );
            }}
          >
            {request.current === '' ? '取消检查' : '停止导入'}
          </ActionButton>
        </div>
      ) : null}
      {error && preview === undefined ? (
        <div role="alert" className={styles.error}>
          {error}
        </div>
      ) : null}
      <p className={styles.notice}>
        任务正文与已包含附件导入为独立历史快照。旧权限、排队指令和运行进程不会恢复。
      </p>
      <div className={styles.actions}>
        <ActionButton
          loading={busy}
          disabled={runtime.bridge === undefined}
          onClick={() => void recover()}
        >
          恢复未完成的导入
        </ActionButton>
      </div>
      {recoveryInfo ? <p role="status">{recoveryInfo}</p> : null}
      {job ? (
        <SettingsGroup title="导入结果">
          <p>
            {job.items.filter((one) => one.state === 'committed').length} 项已导入，
            {job.items.filter((one) => one.state !== 'committed').length} 项未导入。
          </p>
          <ul className={styles.items}>
            {job.items.map((item) => (
              <li className={styles.item} key={item.key}>
                <span>
                  {item.title ??
                    preview?.tasks.find((one) => one.key === item.key)?.title ??
                    '导入任务'}
                  <small>
                    {item.state === 'committed'
                      ? '已创建独立副本'
                      : '未完成；原始任务保持不变，可重新选择文件重试'}
                  </small>
                </span>
                {item.state === 'committed' ? (
                  <ActionButton
                    onClick={() => runtime.open(job.targetWorkspaceId, item.targetSessionId)}
                  >
                    打开任务
                  </ActionButton>
                ) : null}
              </li>
            ))}
          </ul>
        </SettingsGroup>
      ) : null}
      <EditorDialog
        open={preview !== undefined}
        title="任务导入预览"
        onClose={() => {
          if (preview !== undefined) {
            void taskCall(runtime, 'task-import.discard', { previewId: preview.previewId }).catch(
              () => undefined,
            );
          }
          setPreview(undefined);
        }}
        onSubmit={commit}
        disabled={selected.length === 0}
        submitLabel="导入独立副本"
      >
        {busy ? (
          <div role="status">
            正在导入任务…
            <ActionButton
              onClick={() => {
                void taskCall(runtime, 'task-import.cancel', { requestId: request.current }).catch(
                  (reason) => setError(taskError(reason)),
                );
              }}
            >
              停止导入
            </ActionButton>
          </div>
        ) : null}
        <p>
          目标：{runtime.workspaces.find((one) => one.id === target)?.name ?? '未选择'}
          。同名任务创建独立副本。
        </p>
        <ul className={styles.items}>
          {preview?.tasks.map((item) => (
            <li className={styles.item} key={item.key}>
              <Checkbox
                checked={selected.includes(item.key)}
                disabled={item.missingAttachmentCount > 0}
                onChange={(event) =>
                  setSelected((current) =>
                    event.target.checked
                      ? [...current, item.key]
                      : current.filter((key) => key !== item.key),
                  )
                }
              >
                {item.title ?? '未命名任务'}
              </Checkbox>
              <span>
                {item.messageCount} 条消息 · {item.evidenceCount} 条证据
                {item.missingAttachmentCount > 0 ? (
                  <small>缺少 {item.missingAttachmentCount} 项附件，请包含附件重新导出。</small>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        {error ? (
          <div role="alert" className={styles.error}>
            {error}
          </div>
        ) : null}
      </EditorDialog>
    </div>
  );
}
