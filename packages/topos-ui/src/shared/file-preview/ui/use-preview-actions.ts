import { useMemo, useState } from 'react';

import { appMessage } from '../../ui/app-statics.js';
import { useDefaultAppOpener, type DefaultAppOpener } from '../../ui/DefaultAppOpenerProvider.js';
import { bytesFromBase64, type RetrievedPayload } from '../model/file-preview.js';
import type { PreviewAction } from './FilePreviewActions.js';

const ORIGINAL_UNAVAILABLE = '原文件已不可用。请确认文件是否已清理，或重新生成文件。';
const ORIGINAL_FAILED = '原文件下载失败。请检查连接后重试。';

export function leafNameOf(name: string): string {
  return name.split(/[\\/]/u).at(-1) ?? name;
}

interface PreviewActionInput {
  readonly item: RetrievedPayload & { id: string; name: string };
  /** 手上这份就是原件（类型与来源登记的一致），可以直接下载与打开。 */
  readonly directDownload: boolean;
  readonly onDownloadOriginal?: (() => Promise<RetrievedPayload | undefined>) | undefined;
  readonly onReveal?: (() => void) | undefined;
}

/** 取原件；取不到时已经说过话，回 `undefined`。 */
async function fetchOriginal(
  onDownloadOriginal: PreviewActionInput['onDownloadOriginal'],
): Promise<RetrievedPayload | undefined> {
  if (onDownloadOriginal === undefined) {
    return undefined;
  }
  try {
    const value = await onDownloadOriginal();
    if (value === undefined) {
      void appMessage().error(ORIGINAL_UNAVAILABLE);
    }
    return value;
  } catch {
    void appMessage().error(ORIGINAL_FAILED);
    return undefined;
  }
}

/** 打开要的是原件的字节：派生预览先取原件，流式媒体按下载地址取回整份。 */
async function originalBytesOf(
  input: PreviewActionInput,
  download: string,
): Promise<Uint8Array | undefined> {
  if (!input.directDownload) {
    const value = await fetchOriginal(input.onDownloadOriginal);
    return value === undefined ? undefined : bytesFromBase64(value.bytes);
  }
  if (input.item.mediaPreviewUrl === undefined) {
    return bytesFromBase64(input.item.bytes);
  }
  try {
    const response = await fetch(download);
    if (!response.ok) {
      throw new Error(String(response.status));
    }
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    void appMessage().error(ORIGINAL_FAILED);
    return undefined;
  }
}

function saveAs(href: string, name: string): void {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * 预览栏的下载 / 用默认应用打开 / 定位三件事。
 *
 * **打开的永远是原件**：手上这份是派生预览时（类型与来源登记的不一致），先按需取原件，
 * 与「下载原文件」同一条路。打开失败停在这一份文件上（`openFailed`），换一份文件即清除。
 */
export function usePreviewActions(input: PreviewActionInput): {
  readonly actions: PreviewAction[];
  readonly openFailed: boolean;
} {
  const { item } = input;
  const openDefault = useDefaultAppOpener();
  const [downloading, setDownloading] = useState(false);
  const [opening, setOpening] = useState(false);
  const [failedFor, setFailedFor] = useState<string>();
  // 整份文件拼成的 data URL，按内容记住：这一栏随对话页每帧重渲。
  const download = useMemo(
    () =>
      item.mediaPreviewUrl === undefined
        ? `data:${item.mediaType};base64,${item.bytes}`
        : `${item.mediaPreviewUrl}?download=1`,
    [item.mediaType, item.bytes, item.mediaPreviewUrl],
  );
  const fileName = leafNameOf(item.name);

  const downloadOriginal = async () => {
    if (downloading) {
      return;
    }
    setDownloading(true);
    try {
      const value = await fetchOriginal(input.onDownloadOriginal);
      if (value !== undefined) {
        saveAs(`data:${value.mediaType};base64,${value.bytes}`, fileName);
      }
    } finally {
      setDownloading(false);
    }
  };

  const openWithDefaultApp = async (open: DefaultAppOpener) => {
    if (opening) {
      return;
    }
    setOpening(true);
    try {
      const bytes = await originalBytesOf(input, download);
      if (bytes !== undefined) {
        await open({ name: fileName, bytes });
        setFailedFor(undefined);
      }
    } catch {
      setFailedFor(item.id);
    } finally {
      setOpening(false);
    }
  };

  const actions = previewActionsOf(input, {
    download,
    fileName,
    opening,
    downloading,
    ...(openDefault === undefined ? {} : { open: () => void openWithDefaultApp(openDefault) }),
    downloadOriginal: () => void downloadOriginal(),
  });
  return { actions, openFailed: failedFor === item.id };
}

function previewActionsOf(
  input: PreviewActionInput,
  state: {
    readonly download: string;
    readonly fileName: string;
    readonly opening: boolean;
    readonly downloading: boolean;
    readonly open?: () => void;
    readonly downloadOriginal: () => void;
  },
): PreviewAction[] {
  const actions: PreviewAction[] = [];
  const canFetchOriginal = input.directDownload || input.onDownloadOriginal !== undefined;
  if (state.open !== undefined && canFetchOriginal) {
    actions.push({
      key: 'open-default',
      title: '用默认应用打开',
      loading: state.opening,
      onClick: state.open,
    });
  }
  if (input.directDownload) {
    actions.push({
      key: 'download',
      title: '下载文件',
      href: state.download,
      download: state.fileName,
    });
  } else if (input.onDownloadOriginal !== undefined) {
    actions.push({
      key: 'download-original',
      title: '下载原文件',
      loading: state.downloading,
      onClick: state.downloadOriginal,
    });
  }
  if (input.onReveal !== undefined) {
    actions.push({
      key: 'reveal',
      title: '在文件管理器中打开',
      label: '打开文件位置',
      onClick: input.onReveal,
    });
  }
  return actions;
}
