/**
 * 联系表：把 2–6 张图缩小后按网格拼成一张，每格左上角压一个序号，一次请求看完。
 *
 * 识图端点一次请求动辄几十秒到两分钟，而这段时间几乎与图的张数无关——六页渲染图逐张
 * 看是六倍的等待。拼成一张之后，代价是每张图分到的像素变少，所以格子按 1024 像素封顶、
 * 只缩不放，序号牌够大，模型在回答里按序号逐张说。
 */
import {
  blankRaster,
  blit,
  decodeImage,
  drawLabel,
  encodeJpeg,
  shrink,
  type Raster,
} from './raster.js';
import type { ImageBytes } from './types.js';

/** 单格的最大边长。 */
const CELL = 1024;
/** 格与格、格与边之间的留白。 */
const GAP = 16;
/** 格子的最小边长：再小的图也要放得下序号牌。 */
const MIN_CELL = 64;

function columnsFor(count: number): number {
  if (count <= 2) {
    return count;
  }
  return count <= 4 ? 2 : 3;
}

function fitted(source: Raster): Raster {
  const scale = Math.min(1, CELL / source.width, CELL / source.height);
  if (scale === 1) {
    return source;
  }
  return shrink(
    source,
    Math.max(1, Math.round(source.width * scale)),
    Math.max(1, Math.round(source.height * scale)),
  );
}

/**
 * 拼表。任何一张解不了（不是 PNG / JPEG，或文件坏了）即 `undefined`，调用方改为把
 * 各张原图分片放进同一次请求。
 */
export function composeContactSheet(images: readonly ImageBytes[]): ImageBytes | undefined {
  const tiles: Raster[] = [];
  for (const image of images) {
    const decoded = decodeImage(image);
    if (decoded === undefined) {
      return undefined;
    }
    tiles.push(fitted(decoded));
  }
  const columns = columnsFor(tiles.length);
  const rows = Math.ceil(tiles.length / columns);
  const colWidths = Array.from({ length: columns }, (_, col) =>
    Math.max(
      MIN_CELL,
      ...tiles.filter((_, index) => index % columns === col).map((tile) => tile.width),
    ),
  );
  const rowHeights = Array.from({ length: rows }, (_, row) =>
    Math.max(
      MIN_CELL,
      ...tiles.slice(row * columns, row * columns + columns).map((tile) => tile.height),
    ),
  );
  const sheet = blankRaster(
    colWidths.reduce((sum, one) => sum + one, 0) + GAP * (columns + 1),
    rowHeights.reduce((sum, one) => sum + one, 0) + GAP * (rows + 1),
  );
  tiles.forEach((tile, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const left = GAP * (col + 1) + colWidths.slice(0, col).reduce((sum, one) => sum + one, 0);
    const top = GAP * (row + 1) + rowHeights.slice(0, row).reduce((sum, one) => sum + one, 0);
    blit(sheet, tile, left, top);
    drawLabel(sheet, String(index + 1), left, top);
  });
  return encodeJpeg(sheet);
}
