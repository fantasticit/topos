import { useCallback, useState } from 'react';

import { previewModeOf, type RetrievedPayload } from '@/features/file-preview/index.js';

/**
 * 内嵌文件卡的状态机。**从组件里拆出来**，是因为那边已经装不下了（单函数 100 行的闸）。
 *
 * 这里只管四件事：什么时候去取内容、取回来几份、停在哪一档、以及**与右侧预览栏互斥**。
 */
export type InlineFilePhase = 'collapsed' | 'loading' | 'expanded' | 'failed';

/** 文本默认显示差异，渲染型文件默认展示当前版本。 */
export type InlineFileTab = 'diff' | 'before' | 'after';

export interface InlineFileInput {
  readonly fileId: string;
  readonly name: string;
  readonly supersedes?: string | undefined;
  readonly onRetrieve: (id: string) => Promise<RetrievedPayload | undefined>;
  /**
   * 右侧预览栏此刻摆的是哪一件。
   *
   * **它是互斥的判据**：那一栏（宿主那一侧的预览列）一开，转录列当场窄掉一半——用户实测原话「点开后，收不回宽度了」说的就是这件事：
   * 收起内嵌卡当然收不回，宽度是那一栏拿走的。
   */
  readonly sidePreviewId?: string | undefined;
  readonly onCloseSidePreview?: (() => void) | undefined;
  readonly onOpenSidePreview?: ((id: string) => void) | undefined;
}

export function useInlineFile(input: InlineFileInput) {
  const [phase, setPhase] = useState<InlineFilePhase>('collapsed');
  const [payload, setPayload] = useState<RetrievedPayload | null>(null);
  const [previous, setPrevious] = useState<RetrievedPayload | null>(null);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [tab, setTab] = useState<InlineFileTab>('after');
  const { fileId, name, supersedes, onRetrieve } = input;

  const load = useCallback(async () => {
    setPhase('loading');
    try {
      const retrieved = await onRetrieve(fileId);
      if (retrieved === undefined) {
        setFailure(undefined);
        setPhase('failed');
        return;
      }
      setPayload(retrieved);
      setPhase('expanded');
      if (supersedes === undefined) {
        return;
      }
      // 改前那一版取不到不算错：它可能已被清理，卡片照常展开，只是少了差异与对照两档。
      const before = (await onRetrieve(supersedes).catch(() => undefined)) ?? null;
      setPrevious(before);
      if (before !== null) {
        const mode = previewModeOf(retrieved.mediaType, name, retrieved.bytes);
        setTab(mode === 'text' || mode === 'markdown' ? 'diff' : 'after');
      }
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      setPhase('failed');
    }
  }, [fileId, name, onRetrieve, supersedes]);

  const expand = () => {
    if (input.sidePreviewId === fileId) {
      input.onCloseSidePreview?.();
    }
    if (payload === null) {
      void load();
      return;
    }
    setPhase('expanded');
  };

  const toggle = () => {
    if (phase === 'collapsed') {
      expand();
      return;
    }
    if (phase !== 'loading') {
      setPhase('collapsed');
    }
  };

  /** 放大到右侧那一栏：**内嵌这一份同时收起**，同一份内容同一时刻只出现一次。 */
  const openSide = () => {
    setPhase('collapsed');
    input.onOpenSidePreview?.(fileId);
  };

  return { phase, payload, previous, failure, tab, setTab, toggle, openSide };
}

/**
 * 预览取不到时那句话。**三段式**（`control/rules/user-facing-copy.md`）：发生了什么 /
 * 为什么 / 接下来做什么。宿主已经把原因写成人话了（`external-file-notice.ts`），
 * 这里只负责在宿主什么都没说时兜住。
 *
 * **从组件里搬到这里，是因为它有了第二个读者**：图片产物那一格取不到内容时说的是
 * 同一件事。两处各抄一遍的下场是其中一处哪天改了措辞，同一件事在屏幕上出现两种说法。
 *
 * 指路用的页面名由调用方从插件清单取来（`useFilePageTitle`）；取不到就不指路。
 */
export function failureTextOf(reason: string | undefined, pageTitle?: string): string {
  if (reason !== undefined && reason.trim() !== '') {
    return reason;
  }
  const lead = '未取到该文件的内容快照：它可能已被清理，或当前无法读取。';
  return pageTitle === undefined
    ? `${lead}请稍后重试。`
    : `${lead}请在「${pageTitle}」中确认这份文件是否仍然可用，然后重试。`;
}
