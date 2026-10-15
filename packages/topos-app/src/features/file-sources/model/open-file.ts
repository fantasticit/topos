import type {
  FileExplanation,
  RetrievedPayload,
} from '@topos/ui/shared/file-preview/model/index.js';
import type { FileRef } from '@/features/file-sources/model/file-sources.js';

/** 预览栏里摆着的那一份：内容 + 它是谁的（定位按钮与元数据都按 owner 找）。 */
export type OpenedFile = RetrievedPayload & {
  readonly id: string;
  readonly name: string;
  readonly owner: string;
  readonly workspaceId?: string | undefined;
};

/**
 * 点开一份文件：**能取回就预览，取不回就问一句为什么**。
 *
 * 已移除的那几件（只剩记录）直接去问说明——再取一次原件只会换来一个错误。说明也答不出时
 * 什么都不弹：一个什么都不说的浮层比不弹更糟。
 */
export async function openFileTarget(
  target: { readonly ref: FileRef; readonly name: string; readonly removed?: boolean | undefined },
  ports: {
    readonly read: (ref: FileRef) => Promise<RetrievedPayload | undefined>;
    readonly explain: (ref: FileRef) => Promise<FileExplanation | undefined>;
  },
  setPreview: (value: OpenedFile | null) => void,
  setExplained: (value: FileExplanation | null) => void,
): Promise<void> {
  const { ref } = target;
  if (target.removed !== true) {
    const payload = await ports.read(ref).catch(() => undefined);
    if (payload !== undefined) {
      setPreview({
        ...payload,
        id: ref.id,
        name: payload.name ?? target.name,
        owner: ref.owner,
        ...(ref.workspaceId === undefined ? {} : { workspaceId: ref.workspaceId }),
      });
      return;
    }
  }
  const explained = await ports.explain(ref);
  if (explained !== undefined) {
    setExplained(explained);
  }
}
