import { useState } from 'react';
import { Button, Progress } from 'antd';
import { desktopOpenerOf, openExternalLink } from '@/platform/desktop/open-link.js';
import { openDirectory } from '@/platform/desktop/desktop-system.js';
import { SystemDialog } from './SystemPrimitives.js';
import { updateProgress, updateStatus, type OnlineUpdateState } from '../model/online-update.js';
import styles from './online-update.module.css';
export function OnlineUpdateDialog({
  state,
  execute,
  onClose,
}: {
  state: OnlineUpdateState;
  execute(action: string, enabled?: boolean): Promise<void>;
  onClose(): void;
}) {
  const [error, setError] = useState('');
  const busy = ['checking', 'downloading', 'installing'].includes(state.phase);
  const openPackage = async () => {
    if (!state.path) {
      return;
    }
    try {
      setError('');
      await openDirectory(window, state.path, true);
    } catch {
      setError('下载目录未能打开，请复制下方路径后在文件管理器中打开。');
    }
  };
  return (
    <SystemDialog
      title="应用更新"
      onClose={onClose}
      actions={
        <>
          {state.phase === 'failed' && state.releasePage ? (
            <Button
              href={state.releasePage}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => {
                if (desktopOpenerOf(window)) {
                  event.preventDefault();
                  void openExternalLink(window, state.releasePage!);
                }
              }}
            >
              打开发布页
            </Button>
          ) : null}
          {!busy && state.phase !== 'available' && state.phase !== 'ready' ? (
            <Button onClick={() => void execute('check')}>重新检查</Button>
          ) : null}
          {state.phase === 'available' ? (
            <Button type="primary" onClick={() => void execute('download')}>
              下载更新
            </Button>
          ) : null}
          {state.phase === 'ready' && state.route === 'signed' ? (
            <Button type="primary" onClick={() => void execute('install')}>
              重启并安装
            </Button>
          ) : null}
          {state.phase === 'ready' && state.route !== 'signed' ? (
            <Button type="primary" onClick={() => void openPackage()}>
              打开下载目录
            </Button>
          ) : null}
        </>
      }
    >
      <div role={state.phase === 'failed' ? 'alert' : 'status'}>{updateStatus(state)}</div>
      {state.phase === 'ready' && state.error ? (
        <p role="alert">{state.error}已下载的更新将保留，处理后可再次安装。</p>
      ) : null}
      <DownloadProgress state={state} />
      {state.candidate ? (
        <div className={styles.notes} role="region" aria-label="更新说明" tabIndex={0}>
          <h3>版本 {state.candidate.version}</h3>
          <p>{state.candidate.notes || '此发行未提供更新说明。'}</p>
        </div>
      ) : null}
      {state.phase === 'ready' && state.route !== 'signed' ? (
        <>
          <p>
            打开下载目录后，macOS 请打开安装包并将应用拖入「应用程序」；Windows
            请运行安装向导，便携包请解压后替换原目录；Linux 请替换原应用文件。完成后重新启动应用。
          </p>
          <p className={styles.path}>{state.path}</p>
        </>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </SystemDialog>
  );
}

function DownloadProgress({ state }: { state: OnlineUpdateState }) {
  if (state.phase !== 'downloading') {
    return null;
  }
  const progress = updateProgress(state);
  if (progress === undefined) {
    return (
      <p role="status">
        已下载 {new Intl.NumberFormat('zh-CN').format(state.received ?? 0)}{' '}
        字节，正在等待完整大小信息。
      </p>
    );
  }
  return <Progress percent={progress} />;
}
