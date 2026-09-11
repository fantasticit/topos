/**
 * **当前这条会话产出了哪几份东西**——只问这些，不问整个资料库，**且带上限**。
 *
 * ## 它替掉了什么
 *
 * `loadWorkspaceScope` 开场无条件拉一次全量产物。实测一台真实机器上那一次应答是
 * **32532 行、13.4 MB**：一次主线程 JSON 解析，外加一份三万条的数组常驻 React 状态。
 *
 * 而那份全量在开场没有任何消费者。转录与输入区要的是这条会话产出的那几件
 * （`sessionArtifactsOf`）；资料库那一页**进页时本来就会自己重拉一次**
 * （`AppLibrary` 挂载时 `onKindChange('')`），开场那份连它都用不上。
 *
 * ## 为什么切回来也要再问一次
 *
 * 这一问答的是"这条会话产出了什么"，而 `live.library` 此刻装的是上一条会话的那一份。
 * 按"问过就不再问"去重的话，切回去看到的是别人的产物、或者一件都没有。这一问只有
 * 几行，重复的代价远小于答错——所以这里**刻意不记账**（与 `use-session-attach.ts`
 * 那条相反，那边重复订阅会让宿主把整段历史再投影一遍）。
 *
 * ## 与资料库那一页共用一个字段
 *
 * 两者都写 `live.library`，而它们**不会互相冲掉**：路由是互斥的（看得见资料库那页时
 * 就看不见转录），进那一页会重拉全量，切一条会话又会重拉那条的。回到转录页时手里
 * 若是全量，`sessionArtifactsOf` 从全量里筛当前会话，答案照样对。
 *
 * ## 为什么这一问还要带上限
 *
 * 按会话筛之后仍然可能是几万条。实测：工作区 `custw` 的资料库索引 40 MB / 61,162 条，
 * 其中 **61,094 条属于同一条会话**——一次任务把一棵 74,349 个文件的构建产物树放进了
 * 交付目录，收录器一个不落地全收了。那一问答出 **61,094 行 / 38.5 MB**，整份进
 * webview、进 React 状态，`AppTranscript` 每次重画还在这份数组上线性扫一遍。
 * **那就是白屏。**
 *
 * 上限在**宿主那一侧**生效（`library.search-all` 的 `limit`），不是拉回来再截——
 * 38.5 MB 过线本身就是代价。截掉的件数由 `libraryOmitted` 带进状态，转录顶上那句
 * 交代靠它；静默少显示会让用户以为产物丢了。
 */
import { useEffect } from 'react';

import { SESSION_LIBRARY_LIMIT, loadAllArtifacts } from '@/features/library/data/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
type LibraryAction = {
  readonly type: 'hydrate';
  readonly library: readonly LibraryRow[];
  readonly libraryOmitted: number;
};

export function useSessionLibrary(
  bridge: HostBridge | undefined,
  sessionId: string | null,
  dispatch: (action: LibraryAction) => void,
): void {
  useEffect(() => {
    if (bridge === undefined || sessionId === null || sessionId === '') {
      return;
    }
    let dropped = false;
    void loadAllArtifacts(bridge, { sessionId, limit: SESSION_LIBRARY_LIMIT }).then((page) => {
      /*
       * **应答回来时人可能已经切走了。** 不挡的话，慢的那一问会把后到的那条会话的
       * 产物盖成前一条的——而屏幕上没有任何东西说得出为什么这里列的是别人的文件。
       */
      if (!dropped) {
        dispatch({ type: 'hydrate', library: page.rows, libraryOmitted: page.omitted });
      }
    });
    return () => {
      dropped = true;
    };
  }, [bridge, sessionId, dispatch]);
}
