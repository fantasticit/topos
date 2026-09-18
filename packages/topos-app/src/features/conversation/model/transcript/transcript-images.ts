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
