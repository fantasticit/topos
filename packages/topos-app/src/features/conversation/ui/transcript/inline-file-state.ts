import { useCallback, useState } from 'react';

import { type RetrievedPayload } from '@/features/library/index.js';

/**
 * 内嵌文件卡的状态机。**从组件里拆出来**，是因为那边已经装不下了（单函数 100 行的闸）。
 *
 * 这里只管四件事：什么时候去取内容、取回来几份、停在哪一档、以及**与右侧预览栏互斥**。
 */
export type InlineFilePhase = 'collapsed' | 'loading' | 'expanded' | 'failed';

/** 三档。有前一版时默认停在「差异」——打开"外部 Agent 改了什么"，第一眼要看的是改动本身。 */
export type InlineFileTab = 'diff' | 'before' | 'after';

export interface InlineFileInput {
  readonly artifactId: string;
  readonly supersedes?: string | undefined;
  readonly onRetrieve: (id: string) => Promise<RetrievedPayload | undefined>;
  /**
   * 右侧预览栏此刻摆的是哪一件。
   *
   * **它是互斥的判据**：那一栏一开，转录列的栅格就从一栏变两栏
   * （`app-transcript.module.css` 的 `.transcriptLayout[data-preview-open='true']`），
   * 正文列当场窄掉一半——用户实测原话「点开后，收不回宽度了」说的就是这件事：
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
  const { artifactId, supersedes, onRetrieve } = input;

  const load = useCallback(async () => {
    setPhase('loading');
    try {
      const retrieved = await onRetrieve(artifactId);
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
        setTab('diff');
      }
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      setPhase('failed');
    }
  }, [artifactId, onRetrieve, supersedes]);

  const expand = () => {
    if (input.sidePreviewId === artifactId) {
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
    input.onOpenSidePreview?.(artifactId);
  };

  return { phase, payload, previous, failure, tab, setTab, toggle, openSide };
}

/**
 * 预览取不到时那句话。**三段式**（`rules/user-facing-copy.md`）：发生了什么 /
 * 为什么 / 接下来做什么。宿主已经把原因写成人话了（`external-file-notice.ts`），
 * 这里只负责在宿主什么都没说时兜住。
 *
 * **从组件里搬到这里，是因为它有了第二个读者**：图片产物那一格取不到内容时说的是
 * 同一件事。两处各抄一遍的下场是其中一处哪天改了措辞，同一件事在屏幕上出现两种说法。
 *
 * 指路写的是「我的文件」——顶层导航上那一格就叫这个名字（`AppSidebar.tsx`）。
 * 从前这里写的是「资料库」，而界面上没有任何一处叫这个名字。
 */
export function failureTextOf(reason: string | undefined): string {
  if (reason !== undefined && reason.trim() !== '') {
    return reason;
  }
  return '未取到该文件的内容快照：它可能已被清理，或当前无法读取。请在「我的文件」中确认这份文件是否仍然可用，然后重试。';
}
