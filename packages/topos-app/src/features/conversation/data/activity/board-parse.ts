import {
  emptyBoard,
  emptyCursor,
  type TeamBoardData,
} from '@/features/conversation/model/activity/team-board-data.js';
import { asRows, asStrings } from '@/shared/lib/parse-rows.js';

/**
 * 团长在各主题上读到哪儿。**认不出的一律丢掉，不猜。**
 *
 * 一个坏掉的水位比没有更危险：它会把还没看过的结论算成已读，而那些结论从此不再冒头，
 * 且没有任何一处会报错。丢掉之后退化成"这个主题一条都没读过"——多看一遍，可自愈。
 *
 * **两处都走 `emptyCursor()`，不是 `{}`。** 主题是模型自由填的字符串，而 `{}` 带着
 * `Object.prototype`：主题叫 `toString` 的那条结论，查表拿到的是一个函数而不是
 * `undefined`，`seq > Function` 经 `NaN` 恒为 `false`——它从写下那一刻起永远算「已读」。
 * 空的那一份同样中招，所以早返回也得走（完整论证在 `@topos/plugin-team/cursor` 的
 * `emptyCursor` 上）。
 */
function asCursor(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null) {
    return emptyCursor();
  }
  const out: Record<string, number> = emptyCursor();
  for (const [topic, seq] of Object.entries(value)) {
    if (typeof seq === 'number' && Number.isInteger(seq) && seq >= 0) {
      out[topic] = seq;
    }
  }
  return out;
}

export function asBoard(value: unknown): TeamBoardData {
  if (typeof value !== 'object' || value === null) {
    return emptyBoard();
  }
  const body = value as { topics?: unknown; entries?: unknown; cursor?: unknown };
  return {
    cursor: asCursor(body.cursor),
    topics: asStrings(body.topics),
    entries: asRows(body.entries).flatMap((row) => {
      if (typeof row !== 'object' || row === null) {
        return [];
      }
      const item = row as {
        seq?: unknown;
        by?: unknown;
        topic?: unknown;
        content?: unknown;
        at?: unknown;
      };
      if (typeof item.seq !== 'number' || typeof item.topic !== 'string') {
        return [];
      }
      return [
        {
          seq: item.seq,
          by: typeof item.by === 'string' ? item.by : '',
          topic: item.topic,
          content: typeof item.content === 'string' ? item.content : '',
          at: typeof item.at === 'number' ? item.at : 0,
        },
      ];
    }),
  };
}
