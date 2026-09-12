/**
 * **通道没连上时，这几样各自降级成什么。**
 *
 * 它们此前散在 `AppWorkspace.tsx` 里，各写一遍 `live.connected ? … : …`。提出来不是
 * 为了少打几个字：这三格降级成什么**各有各的理由**，而那些理由写在调用点会被下一个
 * 在那里加东西的人挤掉（那份文件顶着 `max-lines` 的 500 行硬顶）。
 */
import type { LiveState } from '@/app/composition/live-state.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

export interface LiveFallbacks {
  readonly library: readonly LibraryRow[];
  readonly libraryOmitted: number;
  readonly modelChannels: LiveState['modelChannels'];
  readonly pagePreview: LiveState['pagePreview'];
}

/**
 * @param offline 通道没连上时那份产物清单的来路（用例与画廊会外部灌一份进来）。
 *   缺席即空表——**那与"宿主说一件都没有"不是一回事**，但屏幕上都是一页空的，
 *   而这一层没有第三种答案可给。
 */
export function liveFallbacks(
  live: LiveState,
  offline: { readonly library?: readonly LibraryRow[] | undefined },
): LiveFallbacks {
  return {
    library: live.connected ? live.library : (offline.library ?? []),
    /*
     * **没连上时说"一件都没少"**：那份外部灌进来的清单（用例、画廊）本来就没经过宿主的
     * 上限。凭空报一个截断数，屏幕上会出现一句谁也对不上的话。
     */
    libraryOmitted: live.connected ? live.libraryOmitted : 0,
    /** 没连上时**没有**渠道表，不是"有一张空表"——引导页据此知道自己还问不了。 */
    modelChannels: live.connected ? live.modelChannels : [],
    /*
     * **没连上时不摆那一格网页。** 它由本机服务提供，而通道断了通常意味着这台机器上
     * 那一摊也不在了；继续立着的话，用户对着一格永远打不开的东西，不知道该等谁。
     */
    pagePreview: live.connected ? live.pagePreview : null,
  };
}
