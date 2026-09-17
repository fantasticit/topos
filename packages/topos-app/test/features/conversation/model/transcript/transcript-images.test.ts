/**
 * 产物棚里**哪些行该当成图**。
 *
 * 判据只有名字：折叠态手上没有内容、媒体类型是空串，而名字是这件产物一开始就有的
 * 事实（与内嵌文件卡那一档同一条规矩）。
 *
 * 「一批图该摆几格」此前也测在这里，现在**没有这个问题了**：一轮产出几张就摆几张，
 * 轨两端各有一颗翻页钮，没滚到的那些不去取。上限连同它那两条用例一起退役。
 */
import { describe, expect, it } from 'vitest';

import {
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
});
