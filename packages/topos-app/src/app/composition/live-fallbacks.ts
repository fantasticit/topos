/**
 * **通道没连上时，这几样各自降级成什么。**
 *
 * 它们此前散在 `AppWorkspace.tsx` 里，各写一遍 `live.connected ? … : …`。提出来不是
 * 为了少打几个字：这三格降级成什么**各有各的理由**，而那些理由写在调用点会被下一个
 * 在那里加东西的人挤掉（那份文件顶着 `max-lines` 的 500 行硬顶）。
 */
import type { LiveState } from '@/app/composition/live-state.js';

export interface LiveFallbacks {
  readonly modelChannels: LiveState['modelChannels'];
  readonly pagePreview: LiveState['pagePreview'];
}

/** 第二个参数是历史签名（外部灌进来的离线数据），这里已不再读它。 */
export function liveFallbacks(live: LiveState, _offline?: unknown): LiveFallbacks {
  return {
    /** 没连上时**没有**渠道表，不是"有一张空表"——引导页据此知道自己还问不了。 */
    modelChannels: live.connected ? live.modelChannels : [],
    /*
     * **没连上时不摆那一格网页。** 它由本机服务提供，而通道断了通常意味着这台机器上
     * 那一摊也不在了；继续立着的话，用户对着一格永远打不开的东西，不知道该等谁。
     */
    pagePreview: live.connected ? live.pagePreview : null,
  };
}
