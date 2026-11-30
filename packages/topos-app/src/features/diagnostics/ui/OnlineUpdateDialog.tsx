import { useState } from 'react';
import { Button, Progress } from 'antd';
import { desktopOpenerOf, openExternalLink } from '@/platform/desktop/open-link.js';
import { openDirectory } from '@/platform/desktop/desktop-system.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import { ActionButton, DialogFooter } from '@topos/ui/v6.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import { ExternalLinkProvider } from '@/shared/ui/ExternalLinkProvider.js';
import '@/shared/ui/markdown.css';
import {
  releaseNotes,
  updateProgress,
  updateStatus,
  type OnlineUpdateState,
} from '../model/online-update.js';
import styles from './online-update.module.css';
export function OnlineUpdateDialog({
  state,
  currentVersion,
  execute,
  onClose,
}: {
  state: OnlineUpdateState;
  currentVersion?: string | undefined;
  execute(action: string, enabled?: boolean): Promise<void>;
  onClose(): void;
}) {
  const [error, setError] = useState('');
  const notes = state.candidate ? releaseNotes(state.candidate.notes, state.candidate.version) : '';
  const openReleaseLink = desktopOpenerOf(window)
    ? (href: string) => {
        void openExternalLink(window, href);
      }
    : undefined;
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
    <AppModal
      open
      title={state.candidate ? `发现新版本 ${state.candidate.version}` : '应用更新'}
      onCancel={onClose}
      mask={{ closable: false }}
      className={styles.dialog ?? ''}
      footer={
        <DialogFooter>
          <ActionButton onClick={onClose}>关闭</ActionButton>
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
        </DialogFooter>
      }
    >
      {state.candidate ? (
        <p className={styles.metadata}>
          {releaseDate(state.candidate.publishedAt)} · 当前版本 {currentVersion ?? '暂不可读取'} →{' '}
          {state.candidate.version}
        </p>
      ) : null}
      <div className={styles.content} role="region" aria-label="更新说明" tabIndex={0}>
        {state.phase !== 'available' ? (
          <div role={state.phase === 'failed' ? 'alert' : 'status'}>{updateStatus(state)}</div>
        ) : null}
        {state.phase === 'ready' && state.error ? (
          <p role="alert">{state.error}已下载的更新将保留，处理后可再次安装。</p>
        ) : null}
        <DownloadProgress state={state} />
        {state.candidate ? (
          <div className={styles.notes}>
            {notes.trim() ? (
              <ExternalLinkProvider open={openReleaseLink}>
                <MarkdownBody text={notes} live={false} />
              </ExternalLinkProvider>
            ) : (
              <p>此发行未提供更新说明。</p>
            )}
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
      </div>
    </AppModal>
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

function releaseDate(timestamp: number | undefined): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(new Date(timestamp).getTime())) {
    return '发布时间暂不可读取';
  }
  return `发布于 ${new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp)}`;
}
