/**
 * **浏览器里那条目录选择的降级路。**
 *
 * 桌面壳里挑目录走的是原生选择器（`pick_path`）。浏览器里没有对等物——
 * `showDirectoryPicker` 只交得出目录名（`project`），交不出宿主要的
 * `/Users/me/project`，理由整段写在 `platform/desktop/pick-folder.ts` 上，那条判断成立。
 *
 * 于是这里换一条路：**绝对路径从跑在 Node 里的宿主来**。宿主列一层目录
 * （`path.browse`），界面画一个目录浏览器，用户一级一级走下去，点「选择当前目录」
 * 那一刻拿到的就是宿主算出来的规范路径。
 *
 * ## 为什么是一个 promise，而不是一个回调
 *
 * 消费方那一侧的契约早就定死了：`onPickFolder: () => Promise<string | undefined>`
 * （`@topos/ui` 的 `SurfaceContext`，原生那条实现的就是它）。降级路要能原地顶上，
 * 形状必须一模一样——否则每个消费方都得认识两种选择器，而那正是"降级"该避免的。
 *
 * 于是 `pick()` 开对话框并返回一个待决的 promise，由「选择当前目录」兑现成路径、
 * 由「取消」与关闭兑现成 `undefined`。**取消必须是 `undefined` 而不是空串**：
 * 空串在调用方那边是一次"选了空目录"，会把已经填好的工作目录清掉，而用户什么都没改。
 */
import { useCallback, useMemo, useRef, useState } from 'react';

import type { DirectoryListing } from '../model/directory-browse.js';
import { NO_DIRECTORIES } from '../model/directory-browse.js';
import type { WorkspaceService } from '../model/workspaces-service.js';
import { messageOf } from '@/shared/lib/report-error.js';
import type { FolderPicker } from '@/shared/ui/FolderPickerProvider.js';

/** 这一层此刻处在哪一档。**`failed` 必须与「这个目录下面没有子目录」分得开。** */
export type FolderBrowserStatus = 'loading' | 'ready' | 'failed';

export interface FolderBrowserPort {
  readonly open: boolean;
  readonly listing: DirectoryListing;
  readonly status: FolderBrowserStatus;
  /** 读不出来时宿主说的那句话（三段式，原样上屏）；没有失败时是空串。 */
  readonly failure: string;
  readonly onRetry?: () => void;
  readonly onEnter: (target: string) => void;
  readonly onUp: () => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

interface BrowserState {
  readonly open: boolean;
  readonly listing: DirectoryListing;
  readonly status: FolderBrowserStatus;
  readonly failure: string;
}

const CLOSED: BrowserState = {
  open: false,
  listing: NO_DIRECTORIES,
  status: 'loading',
  failure: '',
};

export interface FolderBrowser {
  /** 接不上后台服务时是 `undefined`——那一档界面上连按钮都不该出现。 */
  readonly pick: FolderPicker | undefined;
  readonly browser: FolderBrowserPort;
}

export function useFolderBrowser(service: WorkspaceService | undefined): FolderBrowser {
  const [state, setState] = useState<BrowserState>(CLOSED);
  /*
   * **第几次问。** 用户点得比目录列得快是常态（网络盘上一次列举几百毫秒），而先发的
   * 那次晚归时会把用户此刻站着的那一级悄悄换成上一级——屏幕上的路径与他刚点的那个
   * 目录对不上，而状态一直是 `ready`，没有一处说得出发生了什么。只认最后发出去的那次。
   */
  const seqRef = useRef(0);
  const targetRef = useRef<string | undefined>(undefined);
  /** 还没兑现的那个 promise。**同一时刻至多一个**：再点一次，前一个当作取消。 */
  const pendingRef = useRef<((picked: string | undefined) => void) | null>(null);

  const load = useCallback(
    (target: string | undefined) => {
      if (service === undefined) {
        return;
      }
      targetRef.current = target;
      seqRef.current += 1;
      const seq = seqRef.current;
      // 重新问的时候**不清空手上那一份**：清了的话每进一级都先闪一下空目录。
      setState((previous) => ({ ...previous, open: true, status: 'loading', failure: '' }));
      void service.browseDirectories(target).then(
        (listing) => {
          if (seq === seqRef.current) {
            setState((previous) => ({ ...previous, listing, status: 'ready', failure: '' }));
          }
        },
        (reason: unknown) => {
          if (seq === seqRef.current) {
            setState((previous) => ({ ...previous, status: 'failed', failure: messageOf(reason) }));
          }
        },
      );
    },
    [service],
  );

  /** 兑现并收起。**幂等**：promise 已经兑现过就只收起对话框。 */
  const settle = useCallback((picked: string | undefined) => {
    const resolve = pendingRef.current;
    pendingRef.current = null;
    setState(CLOSED);
    resolve?.(picked);
  }, []);

  const pick = useCallback(
    () =>
      new Promise<string | undefined>((resolve) => {
        // 上一次还没兑现就又点了一下：那一次按取消收场，绝不让它悬着。
        pendingRef.current?.(undefined);
        pendingRef.current = resolve;
        setState({ ...CLOSED, open: true });
        load(undefined);
      }),
    [load],
  );

  const browser = useMemo<FolderBrowserPort>(
    () => ({
      open: state.open,
      listing: state.listing,
      status: state.status,
      failure: state.failure,
      onRetry: () => load(targetRef.current),
      onEnter: (target: string) => {
        load(target);
      },
      onUp: () => {
        if (state.listing.parent !== null) {
          load(state.listing.parent);
        }
      },
      onConfirm: () => {
        if (state.listing.path !== '') {
          settle(state.listing.path);
        }
      },
      onCancel: () => {
        settle(undefined);
      },
    }),
    [state, load, settle],
  );

  return { pick: service === undefined ? undefined : pick, browser };
}
