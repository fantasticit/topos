import { useState } from 'react';
import {
  ActionButton,
  Checkbox,
  EditorDialog,
  SelectionDialog,
  SettingsGroup,
  SettingsRow,
} from '@topos/ui/v6.js';
import { formatBytes, type CachePreview, type StoragePort } from '../model/types.js';
import styles from './storage.module.css';
export function CacheManagementSection({ port }: { port: StoragePort }) {
  const [preview, setPreview] = useState<CachePreview>();
  const [selection, setSelection] = useState<readonly string[]>([]);
  const [dialog, setDialog] = useState<'preview' | 'select' | 'confirm'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ deleted: number; skipped: number }>();
  const [query, setQuery] = useState('');
  const load = (mode: 'preview' | 'select') => {
    setBusy(true);
    setError('');
    setResult(undefined);
    void port
      .previewCache()
      .then((value) => {
        setPreview(value);
        setSelection([]);
        setDialog(mode);
      })
      .catch(() => setError('缓存预览未完成，请检查后台服务连接后重试。'))
      .finally(() => setBusy(false));
  };
  return (
    <SettingsGroup title="媒体与缓存" id="cache">
      <SettingsRow
        title="本机缓存"
        description="仅列出提供方明确登记的可重建内容。原文件、媒体和附件不作为缓存删除。"
      >
        <div className={styles.actions}>
          <ActionButton loading={busy} onClick={() => load('preview')}>
            查看内容
          </ActionButton>
          <ActionButton disabled={busy} onClick={() => load('select')}>
            清理缓存
          </ActionButton>
        </div>
      </SettingsRow>
      {error ? <p role="alert">{error}</p> : null}
      {result ? (
        <p role="status">
          已清理 {result.deleted} 项；保留或未完成 {result.skipped} 项。请重新预览以查看最新占用。
        </p>
      ) : null}
      <EditorDialog
        open={dialog === 'confirm'}
        title="清理所选缓存？"
        submitLabel="确认清理"
        danger
        disabled={selection.length === 0}
        onClose={() => setDialog(undefined)}
        onSubmit={async () => {
          if (!preview) {
            return;
          }
          const receipt = await port.clearCache(preview.id, selection);
          setResult({
            deleted: receipt.items.filter((item) => item.status === 'deleted').length,
            skipped: receipt.items.filter((item) => item.status !== 'deleted').length,
          });
          setPreview(undefined);
          setSelection([]);
        }}
      >
        <div className={styles.confirmation}>
          {preview?.entries.length === 0 ? (
            <p>尚无可预览的缓存提供方。其余任务与文件仍可正常使用。</p>
          ) : null}
          {preview?.issues.length ? <p role="alert">部分缓存未能读取，已保留这些文件。</p> : null}
          <p>仅处理已选择的可重建内容。已变化或正在使用的条目将保留；清理不会影响原文件。</p>
          {preview?.entries
            .filter((entry) => selection.includes(entry.id))
            .map((entry) => (
              <div key={entry.id} className={styles.candidate}>
                <div>
                  <strong>{entry.title}</strong>
                  {entry.reason ? <p>{entry.reason}</p> : null}
                </div>
                <span>{formatBytes(entry.bytes)}</span>
              </div>
            ))}
        </div>
      </EditorDialog>
      <SelectionDialog
        open={dialog === 'preview' || dialog === 'select'}
        title="本机缓存"
        query={query}
        onQuery={setQuery}
        onClose={() => setDialog(undefined)}
        footer={
          <div className={styles.actions}>
            <ActionButton onClick={() => setDialog(undefined)}>关闭</ActionButton>
            {dialog === 'select' ? (
              <ActionButton
                emphasis="primary"
                disabled={selection.length === 0}
                onClick={() => setDialog('confirm')}
              >
                继续
              </ActionButton>
            ) : null}
          </div>
        }
      >
        {preview?.entries.length === 0 ? <p>尚无可预览的缓存提供方。</p> : null}
        {preview &&
        preview.entries.length > 0 &&
        !preview.entries.some((entry) => entry.title.includes(query)) ? (
          <p>没有匹配的缓存类别。</p>
        ) : null}
        {preview?.entries
          .filter((entry) => entry.title.includes(query))
          .map((entry) => (
            <div key={entry.id} className={styles.candidate}>
              {dialog === 'select' ? (
                <Checkbox
                  aria-label={`选择${entry.title}`}
                  disabled={!entry.clearable}
                  checked={selection.includes(entry.id)}
                  onChange={(event) =>
                    setSelection((current) =>
                      event.target.checked
                        ? [...current, entry.id]
                        : current.filter((id) => id !== entry.id),
                    )
                  }
                />
              ) : null}
              <div>
                <strong>{entry.title}</strong>
                {entry.reason ? <p>{entry.reason}</p> : null}
              </div>
              <span>{formatBytes(entry.bytes)}</span>
            </div>
          ))}
        {preview?.issues.length ? <p role="alert">部分缓存未能读取，已保留这些文件。</p> : null}
      </SelectionDialog>
    </SettingsGroup>
  );
}
