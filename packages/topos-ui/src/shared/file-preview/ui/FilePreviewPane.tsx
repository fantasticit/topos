import { BackButton } from '../../ui/BackButton.js';
import { Button } from '../../../illustrated/controls.js';
import { Download as DownloadSimple, FolderOpen, X } from '../../../icons.js';
import { useMemo, useState, type ComponentProps } from 'react';
import { appMessage } from '../../ui/app-statics.js';

import { humanBytes } from '../../lib/human-bytes.js';
import { previewModeOf, type RetrievedPayload } from '../model/index.js';
import { FilePreviewBody } from './FilePreviewBody.js';
import styles from './file-preview-pane.module.css';

/** 建一次反复用：现建一个格式器要二十来微秒，而表格里每一行、每一次重画都要调它。 */
const FILE_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });

export function formatFileTime(value: number): string {
  return FILE_TIME.format(new Date(value));
}

/**
 * 预览栏头部那一行的元数据。**全由文件来源给**：平台不认识文件的类别，只把来源给的
 * 类型文字原样摆出来（硬切 C3c）。
 */
export interface FilePreviewMeta {
  readonly typeLabel?: string | undefined;
  readonly bytes: number;
  readonly updatedAt: number;
  readonly mediaType: string;
}

/** 慢速读取才挂载；固定正文高度，避免加载完成时预览栏跳动。 */
export function PendingFilePreview(props: { name: string; onClose: () => void }) {
  return (
    <aside className={styles.previewPane} data-preview-loading="true" aria-busy="true">
      <header className={styles.previewHead}>
        <div className={styles.previewIdentity}>
          <strong title={props.name}>{props.name}</strong>
        </div>
        <div className={styles.previewActions}>
          <Button
            type="text"
            aria-label="关闭预览"
            icon={<X size={16} />}
            onClick={props.onClose}
          />
        </div>
      </header>
      <div className={styles.previewBody} role="status">
        <span>正在准备预览…</span>
        <div className={styles.pendingLines} aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      </div>
    </aside>
  );
}

/**
 * 一份文件的预览栏：标题、元数据、下载 / 定位 / 关闭三枚动作，再加正文。
 *
 * 对话检视、工作区文件浏览器与文件页共用这一份（硬切 C3c 从资料库页迁出）。
 * **定位按钮不给即不摆**：摆了就是邀请一次不会发生的交互；它由调用方按来源有没有声明
 * 定位方法决定，并已绑好了是哪一份文件。
 */
export function FilePreviewPane(props: {
  item: RetrievedPayload & { id: string; name: string };
  metadata?: FilePreviewMeta | undefined;
  onReveal?: (() => void) | undefined;
  /** 派生预览与原件类型不同时，按需取原件以供下载。 */
  onDownloadOriginal?: (() => Promise<RetrievedPayload | undefined>) | undefined;
  closeLabel?: string;
  closeRef?: ComponentProps<typeof Button>['ref'];
  onClose: () => void;
}) {
  const [downloading, setDownloading] = useState(false);
  const downloadOriginal = async () => {
    if (props.onDownloadOriginal === undefined || downloading) {
      return;
    }
    setDownloading(true);
    try {
      const original = await props.onDownloadOriginal();
      if (original === undefined) {
        void appMessage().error('原文件已不可用。请确认文件是否已清理，或重新生成文件。');
        return;
      }
      const anchor = document.createElement('a');
      anchor.href = `data:${original.mediaType};base64,${original.bytes}`;
      anchor.download = props.item.name.split(/[\\/]/u).at(-1) ?? props.item.name;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
    } catch {
      void appMessage().error('原文件下载失败。请检查连接后重试。');
    } finally {
      setDownloading(false);
    }
  };
  const mode = useMemo(
    () => previewModeOf(props.item.mediaType, props.item.name, props.item.bytes),
    [props.item.mediaType, props.item.name, props.item.bytes],
  );
  // 整份文件拼成的 data URL，按内容记住：这一栏随对话页每帧重渲。
  const download = useMemo(
    () =>
      props.item.mediaPreviewUrl === undefined
        ? `data:${props.item.mediaType};base64,${props.item.bytes}`
        : `${props.item.mediaPreviewUrl}?download=1`,
    [props.item.mediaType, props.item.bytes, props.item.mediaPreviewUrl],
  );
  const directDownload =
    (props.metadata !== undefined && props.metadata.mediaType === props.item.mediaType) ||
    (props.metadata === undefined && props.onDownloadOriginal === undefined);
  return (
    <aside
      className={styles.previewPane}
      data-preview-overlay="true"
      data-preview-mode={mode}
      data-preview-id={props.item.id}
    >
      <header className={styles.previewHead}>
        <div className={styles.previewIdentity}>
          <strong title={props.item.name}>{props.item.name}</strong>
          <span className={styles.previewMeta}>
            <span>可用</span>
            {props.metadata === undefined ? null : (
              <>
                {props.metadata.typeLabel === undefined ? null : (
                  <span>{props.metadata.typeLabel}</span>
                )}
                <span>{humanBytes(String(props.metadata.bytes))}</span>
                <span>{formatFileTime(props.metadata.updatedAt)}</span>
              </>
            )}
          </span>
        </div>
        <div className={styles.previewActions}>
          {directDownload ? (
            <Button
              type="text"
              size="small"
              aria-label="下载文件"
              title="下载文件"
              icon={<DownloadSimple size={15} />}
              href={download}
              download={props.item.name.split(/[\\/]/u).at(-1)}
            />
          ) : null}
          {!directDownload && props.onDownloadOriginal !== undefined ? (
            <Button
              type="text"
              size="small"
              aria-label="下载原文件"
              title="下载原文件"
              icon={<DownloadSimple size={15} />}
              loading={downloading}
              onClick={() => void downloadOriginal()}
            />
          ) : null}
          {props.onReveal === undefined ? null : (
            <Button
              type="text"
              size="small"
              aria-label="打开文件位置"
              title="在文件管理器中打开"
              /*
               * **与表格行末那枚同一个图标。** `ArrowSquareOut` 在这个界面里已经有
               * 固定含义了（去浏览器、去另一个页面打开），拿它表示"在文件管理器里
               * 定位这个文件"会让同一枚图形在一屏里说两件事。
               */
              icon={<FolderOpen size={15} />}
              onClick={props.onReveal}
            />
          )}
          {props.closeLabel?.startsWith('返回') ? (
            <BackButton
              ref={props.closeRef}
              aria-label={props.closeLabel}
              data-close-preview="true"
              onClick={props.onClose}
            >
              {props.closeLabel}
            </BackButton>
          ) : (
            <Button
              ref={props.closeRef}
              type="text"
              aria-label={props.closeLabel ?? '关闭预览'}
              title={props.closeLabel}
              data-close-preview="true"
              icon={<X size={16} />}
              onClick={props.onClose}
            />
          )}
        </div>
      </header>
      <div className={styles.previewBody}>
        <FilePreviewBody item={props.item} mode={mode} />
      </div>
    </aside>
  );
}
