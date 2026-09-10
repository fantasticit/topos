/**
 * 产物棚里**哪些行该当成图**，以及一批图该摆几格。
 *
 * 判据只有名字：折叠态手上没有内容、媒体类型是空串，而名字是这件产物一开始就有的
 * 事实（与内嵌文件卡那一档同一条规矩）。摆几格是纯算术，单独测在这里，好让组件那一层
 * 只管画。
 */
import { describe, expect, it } from 'vitest';

import {
  IMAGE_TILE_KEPT,
  IMAGE_TILE_LIMIT,
  imageTilesOf,
  isImageArtifactRow,
  splitImageArtifacts,
} from '@/features/conversation/model/transcript/transcript-images.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

function row(id: string, name?: string, extra: Partial<GuiRow> = {}): GuiRow {
  return {
    id,
    kind: 'artifact',
    seq: 1,
    ...(name === undefined ? {} : { name }),
    ...extra,
  } as GuiRow;
}

describe('转录里的图片产物', () => {
  it('按名字认图，认不出的一律不当图', () => {
    expect(isImageArtifactRow(row('a', 'page-99.png'))).toBe(true);
    expect(isImageArtifactRow(row('b', 'shots/a.JPG'))).toBe(true);
    expect(isImageArtifactRow(row('c', 'logo.svg'))).toBe(true);
    expect(isImageArtifactRow(row('d', 'diagram.psd'))).toBe(false);
    expect(isImageArtifactRow(row('e', 'report.md'))).toBe(false);
    expect(isImageArtifactRow(row('f'))).toBe(false);
  });

  it('折叠行永远不是图——它代表的是"还有多少件没画"，不是一件产物', () => {
    expect(isImageArtifactRow(row('g', 'x.png', { overflow: 4 }))).toBe(false);
  });

  it('分流保序：图归图、其余归其余，各自内部次序不动', () => {
    const rows = [
      row('1', 'a.png'),
      row('2', 'notes.md'),
      row('3', 'b.png'),
      row('4', 'bundle.zip'),
      row('5', 'c.png'),
    ];

    const split = splitImageArtifacts(rows);

    expect(split.images.map((each) => each.id)).toEqual(['1', '3', '5']);
    expect(split.others.map((each) => each.id)).toEqual(['2', '4']);
  });

  it('不超过上限时全部摆出来，没有被省略的', () => {
    const images = Array.from({ length: IMAGE_TILE_LIMIT }, (_, index) =>
      row(String(index), `${String(index)}.png`),
    );

    expect(imageTilesOf(images)).toEqual({ tiles: images, hidden: 0 });
  });

  it('超过上限时留前几张，其余的份数如实说出来', () => {
    const images = Array.from({ length: 14 }, (_, index) =>
      row(String(index), `${String(index)}.png`),
    );

    const tiles = imageTilesOf(images);

    expect(tiles.tiles.map((each) => each.id)).toEqual(['0', '1', '2']);
    expect(tiles.tiles).toHaveLength(IMAGE_TILE_KEPT);
    expect(tiles.hidden).toBe(14 - IMAGE_TILE_KEPT);
  });
});
