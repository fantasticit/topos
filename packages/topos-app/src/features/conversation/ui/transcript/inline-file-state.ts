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
