import { useEffect, useRef, useState } from 'react';
import { ActionButton, SettingsGroup, SettingsRow, TextField } from '@topos/ui/v6.js';
import { useFolderPickerWithError } from '@/shared/ui/FolderPickerProvider.js';
import {
  installPreviewOf,
  type PluginInstallPreview,
  type PluginManagementBridge,
} from '@/features/capabilities/model/plugin-management.js';
import styles from './plugin-management.module.css';

interface LocalCatalog {
  catalogId: string;
  entries: { id: string; label: string; sha256: string }[];
}
/** 目录身份与候选内容由宿主冻结，界面不自行读取或安装归档。 */
export function LocalPluginCatalog(props: {
  bridge: PluginManagementBridge;
  onPreview: (preview: PluginInstallPreview) => void;
}) {
  const pick = useFolderPickerWithError();
  const [directory, setDirectory] = useState('');
  const [catalog, setCatalog] = useState<LocalCatalog>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  useEffect(
    () => () => {
      ++generation.current;
    },
    [],
  );
  const run = async (read: () => Promise<void>) => {
    setBusy(true);
    setError(false);
    try {
      await read();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  const inspect = async (path: string) => {
    const owner = ++generation.current;
    setCatalog(undefined);
    const value = (await props.bridge.call('plugin.catalog.inspect', {
      directory: path,
    })) as LocalCatalog;
    if (owner === generation.current) {
      setDirectory(path);
      setCatalog(value);
    }
  };
  const preview = async (entryId: string) => {
    const owner = generation.current;
    const value = installPreviewOf(
      await props.bridge.call('plugin.catalog.preview-install', {
        catalogId: catalog!.catalogId,
        entryId,
      }),
    );
    if (owner === generation.current) {
      props.onPreview(value);
    } else {
      await props.bridge.call('plugin.install.cancel', { operationId: value.candidateId });
    }
  };
  return (
    <section className={styles.form}>
      <p>从本机目录检查发行索引和内容摘要。在线目录未连接。</p>
      <TextField
        label="本机目录路径"
        value={directory}
        disabled={busy}
        onChange={(event) => {
          setDirectory(event.target.value);
          setCatalog(undefined);
          ++generation.current;
        }}
      />
      <div className={styles.actions}>
        <ActionButton
          disabled={busy || !directory.trim()}
          onClick={() => void run(() => inspect(directory.trim()))}
        >
          读取目录
        </ActionButton>
        <ActionButton
          disabled={busy || !pick}
          onClick={() =>
            void run(async () => {
              const path = await pick?.();
              if (path) {
                await inspect(path);
              }
            })
          }
        >
          选择目录
        </ActionButton>
      </div>
      {busy ? <p role="status">正在核对本机内容…</p> : null}
      {error ? <p role="alert">目录或内容检查未完成，请确认索引有效、文件可读后重试。</p> : null}
      {catalog ? (
        <SettingsGroup title={`可用内容 · ${catalog.entries.length}`}>
          {catalog.entries.length === 0 ? <p>此目录没有可用的发行内容。</p> : null}
          {catalog.entries.map((entry) => (
            <SettingsRow
              key={entry.id}
              title={entry.label}
              description="安装前会重新核对内容摘要与兼容性。"
            >
              <ActionButton disabled={busy} onClick={() => void run(() => preview(entry.id))}>
                检查安装
              </ActionButton>
            </SettingsRow>
          ))}
        </SettingsGroup>
      ) : (
        <p>尚未读取本机目录。</p>
      )}
    </section>
  );
}
