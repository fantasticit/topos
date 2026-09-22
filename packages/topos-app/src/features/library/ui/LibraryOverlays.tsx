import { Button, Typography } from 'antd';
import { DownloadSimple, FolderOpen, X } from '@phosphor-icons/react';
import { useMemo } from 'react';

import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { humanBytes } from '@/shared/lib/human-bytes.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import type { ArtifactExplanation } from '../model/library-explain.js';
import { previewModeOf, type RetrievedPayload } from '../model/library-preview.js';
import styles from './app-library.module.css';
import { formatLibraryTime, KIND_LABELS } from './library-labels.js';
import { LibraryPreviewBody } from './LibraryPreviewBody.js';

/*
 * 「我的文件」页与对话页共用的那两个浮层，以及点开一行的那条路。
 *
 * 从 `AppLibrary.tsx` 搬出来单独成文件：对话页首屏就要用它们，而打包按文件切分——
 * 同一个文件里还住着整张表格页的话，那一页就没法按路由懒加载。
 */

/**
 * 点开一行。
 *
 * **已清理的仍然不去取回**——取不回来的东西不该发起取回，那一路只会换来一个错误码。
 * 它改为去问一句解释：墓碑是一条信息（"过期清理了"），不是一条错误。
 *
 * **可用的那一行取回落空时也退回去问解释**：列表是一份快照，列完之后它可能刚好被
 * 清理掉。此时静默什么都不做，就又回到了原来那个哑巴状态。
 */
/*
 * **出处从行上取，就地交出去。**
 *
 * 「我的文件」列的是所有工作区里的产物，而宿主在分派任何 `library.*` 之前先按
 * `workspaceId` 取工作区——缺了它就落到当前选中的那一个，于是别处那几行查不到、
 * 抛错、这一路一个字都不说。取内容与问解释是两条各自独立的路径，两条都要带。
 */
export async function openLibraryRow(
  item: LibraryRow,
  handlers: {
    onRetrieve?:
      | ((id: string, workspaceId: string | undefined) => Promise<RetrievedPayload | undefined>)
      | undefined;
    onExplain?:
      | ((id: string, workspaceId: string | undefined) => Promise<ArtifactExplanation | undefined>)
      | undefined;
  },
  setPreview: (value: (RetrievedPayload & { id: string; name: string }) | null) => void,
  setExplained: (value: ArtifactExplanation | null) => void,
): Promise<void> {
  if (item.status !== 'cleaned') {
    const payload = await handlers.onRetrieve?.(item.id, item.workspaceId);
    if (payload !== undefined) {
      setPreview({ ...payload, id: item.id, name: payload.name ?? item.name });
      return;
    }
  }
  const explained = await handlers.onExplain?.(item.id, item.workspaceId);
  // 宿主给不出解释时不弹一个空壳浮层：一个什么都不说的弹窗比不弹更糟。
  if (explained !== undefined) {
    setExplained(explained);
  }
}

/**
 * 一份产物的结局。三种结局在 `data-explain-kind` 上分得开——它们的后续处置完全不同：
 * 可用的能取回，已清理的只剩元数据，不存在的说明标识本身就错了。
 */
export function ExplainOverlay(props: { explained: ArtifactExplanation; onClose: () => void }) {
  return (
    <AppModal
      open
      centered
      footer={null}
      width={560}
      closeIcon={
        <span data-close-explain="true">
          <X size={16} />
        </span>
      }
      title={props.explained.name ?? props.explained.id}
      onCancel={props.onClose}
    >
      <div
        data-explain-overlay="true"
        data-explain-id={props.explained.id}
        data-explain-kind={props.explained.kind}
      >
        <Typography.Paragraph>{props.explained.text}</Typography.Paragraph>
      </div>
    </AppModal>
  );
}

export function PreviewOverlay(props: {
  item: RetrievedPayload & { id: string; name: string };
  metadata?: LibraryRow | undefined;
  /**
   * 在文件管理器里定位这一件。**出处必须一起交**：它可能属于另一个工作区
   * （「我的文件」是跨工作区的一页），而宿主按这一格取工作区。
   */
  onReveal?: ((id: string, workspaceId: string | undefined) => Promise<void>) | undefined;
  onClose: () => void;
}) {
  const mode = useMemo(
    () => previewModeOf(props.item.mediaType, props.item.name, props.item.bytes),
    [props.item.mediaType, props.item.name, props.item.bytes],
  );
  // 整份文件拼成的 data URL，按内容记住：这一栏随对话页每帧重渲。
  const download = useMemo(
    () => `data:${props.item.mediaType};base64,${props.item.bytes}`,
    [props.item.mediaType, props.item.bytes],
  );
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
                <span>{KIND_LABELS[props.metadata.kind] ?? props.metadata.kind}</span>
                <span>{humanBytes(String(props.metadata.bytes))}</span>
                <span>{formatLibraryTime(props.metadata.createdAt)}</span>
              </>
            )}
          </span>
        </div>
        <div className={styles.previewActions}>
          {props.metadata === undefined || props.metadata.mediaType === props.item.mediaType ? (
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
              onClick={() => void props.onReveal?.(props.item.id, props.metadata?.workspaceId)}
            />
          )}
          <Button
            type="text"
            aria-label="关闭预览"
            data-close-preview="true"
            icon={<X size={16} />}
            onClick={props.onClose}
          />
        </div>
      </header>
      <div className={styles.previewBody}>
        <LibraryPreviewBody item={props.item} mode={mode} />
      </div>
    </aside>
  );
}
