import { type LibraryRow } from './library-row.js';

/** 类型识别不出来时宿主给的那个值。带着它的那条**信息更少**。 */
const UNKNOWN_MEDIA_TYPE = 'application/octet-stream';

/**
 * 同一份字节在列表里只占一行。
 *
 * 为什么在界面这一侧折叠：产生重复的那条路已经修了（`artifact/collect.ts` 现在按
 * 摘要去重），但**盘上已经留下的那些还在**，而索引是只追加的——过去写下的东西不会
 * 因为今天修了 bug 就消失。用户看的是界面，界面因此要能容忍历史残渣。
 *
 * 判据是**内容摘要**，不是名字：那两条的名字恰恰不同（一个带扩展名、一个是人读的
 * 标题），按名字去重什么都抓不到。老宿主不回传摘要时一条都不折——宁可显示重复，
 * 也不能把两件不同的东西错并成一件。
 */
export function foldLibraryDuplicates(items: readonly LibraryRow[]): readonly LibraryRow[] {
  const keep = new Map<string, LibraryRow>();
  const order: string[] = [];
  const result: LibraryRow[] = [];

  for (const item of items) {
    if (item.digest === undefined || item.digest === '') {
      result.push(item);
      continue;
    }
    // 空间要进键：两个空间里各有一份同样的文件是事实，不是重复。
    const key = `${item.workspaceId ?? ''}\0${item.digest}`;
    const previous = keep.get(key);
    if (previous === undefined) {
      keep.set(key, item);
      order.push(key);
      result.push(item);
      continue;
    }
    keep.set(key, richer(previous, item));
  }

  // 位置沿用**第一次出现**的那个：折叠不是重排，列表按时间排过序了。
  return result.map((item) => {
    if (item.digest === undefined || item.digest === '') {
      return item;
    }
    return keep.get(`${item.workspaceId ?? ''}\0${item.digest}`) ?? item;
  });
}

/**
 * 两条同摘要的记录留哪一条。
 *
 * **先看类型识别得出来没有**：收录那条带扩展名，`document` / `text/markdown` 都在；
 * 显式发布那条常常是 `other` / `application/octet-stream`（模型给的名字没有扩展名，
 * 嗅不出来）。折叠掉信息多的那条，用户会以为类型识别坏了。
 * 都识别不出时留较新的——那是他最近一次的动作。
 */
function richer(left: LibraryRow, right: LibraryRow): LibraryRow {
  const leftKnown = left.mediaType !== UNKNOWN_MEDIA_TYPE;
  const rightKnown = right.mediaType !== UNKNOWN_MEDIA_TYPE;
  if (leftKnown !== rightKnown) {
    return leftKnown ? left : right;
  }
  return right.createdAt >= left.createdAt ? right : left;
}
