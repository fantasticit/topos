import { Button, Space, Typography } from 'antd';
import { X } from '@phosphor-icons/react';
import { useRef, useState } from 'react';

import { type LibraryRow } from '../model/library-row.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import type { ArtifactExplanation } from '../model/library-explain.js';
import { FilePreviewPane, type RetrievedPayload } from '@topos/ui/shared/file-preview/index.js';
import { KIND_LABELS } from './library-labels.js';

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
  onCreatePage?: ((id: string, workspaceId: string | undefined) => Promise<void>) | undefined;
  onSaveCloud?:
    ((id: string, workspaceId: string | undefined, name: string) => Promise<void>) | undefined;
  onClose: () => void;
}) {
  const { metadata, onReveal, item } = props;
  const savingCloudRef = useRef(false);
  const [savingCloud, setSavingCloud] = useState(false);
  const saveCloud = () => {
    if (savingCloudRef.current || props.onSaveCloud === undefined) {
      return;
    }
    savingCloudRef.current = true;
    setSavingCloud(true);
    void props.onSaveCloud(item.id, metadata?.workspaceId, item.name).then(
      () => {
        savingCloudRef.current = false;
        setSavingCloud(false);
      },
      () => {
        savingCloudRef.current = false;
        setSavingCloud(false);
      },
    );
  };
  return (
    <FilePreviewPane
      item={item}
      extraAction={
        <Space wrap>
          {props.onSaveCloud === undefined ? null : (
            <Button size="small" loading={savingCloud} disabled={savingCloud} onClick={saveCloud}>
              保存到云端资料
            </Button>
          )}
          {props.onCreatePage !== undefined &&
          (item.mediaType.startsWith('text/html') || /\.html?$/iu.test(item.name)) ? (
            <Button
              size="small"
              onClick={() => void props.onCreatePage?.(item.id, metadata?.workspaceId)}
            >
              创建协作页面
            </Button>
          ) : null}
        </Space>
      }
      metadata={
        metadata === undefined
          ? undefined
          : {
              typeLabel: KIND_LABELS[metadata.kind] ?? metadata.kind,
              bytes: metadata.bytes,
              updatedAt: metadata.createdAt,
              mediaType: metadata.mediaType,
            }
      }
      onReveal={
        onReveal === undefined ? undefined : () => void onReveal(item.id, metadata?.workspaceId)
      }
      onClose={props.onClose}
    />
  );
}
