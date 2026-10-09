/**
 * **当前这条会话产出了哪几份文件**——只问这些，不问整个文件来源，**且带上限**。
 *
 * 硬切 C3c 起问的是通用文件来源（U15）：目录里每一份登记的来源各问一次、带着 owner；
 * 平台不再认识「资料库」。没有任何来源（插件停用）即不问、表为空——不留空洞。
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
 * 从前两者都写 `live.library`；C3c 起这一份写 `live.files`，与「我的文件」页互不相干。
 *
 * ## 为什么这一问还要带上限
 *
 * 按会话筛之后仍然可能是几万条。实测：工作区 `custw` 的资料库索引 40 MB / 61,162 条，
 * 其中 **61,094 条属于同一条会话**——一次任务把一棵 74,349 个文件的构建产物树放进了
 * 交付目录，收录器一个不落地全收了。那一问答出 **61,094 行 / 38.5 MB**，整份进
 * webview、进 React 状态，`AppTranscript` 每次重画还在这份数组上线性扫一遍。
 * **那就是白屏。**
 *
 * 上限在**来源那一侧**生效（列举入参的 `limit`），不是拉回来再截——
 * 38.5 MB 过线本身就是代价。截掉的件数由 `filesOmitted` 带进状态，转录顶上那句
 * 交代靠它；静默少显示会让用户以为产物丢了。
 */
import { useEffect, useMemo } from 'react';

import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import { fileSourcesOf, listFiles, type FileEntry } from '@/features/file-sources/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/** 一条会话至多拉回多少份（与此前资料库按会话那一档同值）。 */
export const SESSION_FILE_LIMIT = 200;

type FilesAction = {
  readonly type: 'hydrate';
  readonly files: readonly FileEntry[];
  readonly filesOmitted: number;
};

export function useSessionFiles(
  bridge: HostBridge | undefined,
  catalog: readonly PluginCatalogRow[],
  sessionId: string | null,
  dispatch: (action: FilesAction) => void,
): void {
  const sources = useMemo(() => fileSourcesOf(catalog), [catalog]);
  /* 来源的身份按内容记：目录每次重读都换新数组，按身份依赖会让同一条会话反复重拉。 */
  const signature = sources
    .map((source) => `${source.owner}\u0000${source.id}\u0000${source.list}`)
    .join('\u0001');
  useEffect(() => {
    if (bridge === undefined || sessionId === null || sessionId === '') {
      return;
    }
    if (sources.length === 0) {
      dispatch({ type: 'hydrate', files: [], filesOmitted: 0 });
      return;
    }
    let dropped = false;
    void listFiles(bridge, sources, { sessionId, limit: SESSION_FILE_LIMIT }).then(
      (page) => {
        /*
         * **应答回来时人可能已经切走了。** 不挡的话，慢的那一问会把后到的那条会话的
         * 文件盖成前一条的——而屏幕上没有任何东西说得出为什么这里列的是别人的文件。
         */
        if (!dropped) {
          dispatch({ type: 'hydrate', files: page.entries, filesOmitted: page.omitted });
        }
      },
      () => undefined,
    );
    return () => {
      dropped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 来源按内容签名依赖，见上
  }, [bridge, sessionId, dispatch, signature]);
}
