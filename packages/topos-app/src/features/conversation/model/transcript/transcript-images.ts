/**
 * 产物棚里**哪些行该当成图**，以及一批图该摆几格。
 *
 * 用户原话：「我想看图片，对话消息看不到」。此前一件图片产物在转录里是一行文件名，
 * 点一次才看得到——**让他先点一次才看得到，那一次点击就是设计的失败本身**。
 *
 * **判据只有名字。** 折叠态手上没有内容、媒体类型是空串（内嵌文件卡上修过的同一件事），
 * 而名字是这件产物一开始就有的事实。认不出的一律不当图：一个打不开的图片框比一行
 * 老老实实的文件名更糟——那是在承诺一件做不到的事。
 */
import { isArtifactOverflowRow } from '@/features/conversation/model/transcript/transcript-artifacts.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { previewModeOf } from '@/features/library/model/index.js';

/**
 * 一批图最多摆几格。
 *
 * 4 是按 2×2 一屏看得完取的，也正是现场那一批（四张真机截图）的数量。它与
 * `TURN_ARTIFACT_LIMIT` 是两件事：那一条数的是**行**（一轮至多列几件交付物），
 * 这一条数的是**格**。两条各自成立，被省略的份数也各说各的，加起来才是全部。
 */
export const IMAGE_TILE_LIMIT = 4;

/** 超过上限时留下几张。留 3 张 + 一格入口，仍然是 2×2，行高不跳。 */
export const IMAGE_TILE_KEPT = 3;

/** 这一行是不是一张图。**折叠行永远不是**——它代表的是"还有多少件没画"。 */
export function isImageArtifactRow(row: GuiRow): boolean {
  if (row.kind !== 'artifact' || isArtifactOverflowRow(row)) {
    return false;
  }
  return previewModeOf('', row.name ?? '') === 'image';
}

export interface ImageArtifactSplit {
  readonly images: readonly GuiRow[];
  readonly others: readonly GuiRow[];
}

/** 分流。**两边内部各自保序**：同一轮里先产出的仍然排在前面。 */
export function splitImageArtifacts(rows: readonly GuiRow[]): ImageArtifactSplit {
  return {
    images: rows.filter(isImageArtifactRow),
    others: rows.filter((row) => !isImageArtifactRow(row)),
  };
}

export interface ImageTiles {
  readonly tiles: readonly GuiRow[];
  /** 没摆出来的有几张。**0 与"有但没说"是两件事**，所以它恒有值，由调用方判是否成行。 */
  readonly hidden: number;
}

/**
 * 摆几格。
 *
 * 超过上限时**不是摆满 4 格再省略**，而是摆 3 格 + 一格入口：省略掉的那些必须有一处
 * 说得出还有多少、点得进去。默默少几张是本仓明令禁止的形态。
 */
export function imageTilesOf(images: readonly GuiRow[]): ImageTiles {
  if (images.length <= IMAGE_TILE_LIMIT) {
    return { tiles: images, hidden: 0 };
  }
  return { tiles: images.slice(0, IMAGE_TILE_KEPT), hidden: images.length - IMAGE_TILE_KEPT };
}
