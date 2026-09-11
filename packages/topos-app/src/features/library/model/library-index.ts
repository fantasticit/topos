/**
 * **按标识查一件产物，用表不用线性扫。**
 *
 * 这是同一段代码在两处各抄了一遍的收口（`AppTranscript` 与 `use-workspace-navigation`
 * 各有一个 `libraryItemOf`，逐字相同）。两处都写成 `library.find((item) => item.id === id)`
 * ——**问的是"按标识查一条"，做的却是把整张表扫一遍**，而它挂在"点开一件产物"这个
 * 动作上，每点一次扫一次。
 *
 * 实测那份表有 61,094 行。上限落地之后规模小了，但这与规模无关：**按标识查用表是本来
 * 就该这么写的**，而它顺手把"表一大就慢"这条尾巴一起剪了。
 *
 * 索引由调用方 `useMemo` 持有（键是那份行数组），因此一次重画只建一次表。
 */
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

export type LibraryIndex = ReadonlyMap<string, LibraryRow>;

/**
 * 建索引。**同一个标识出现两次时先到的那条优先**——与从前 `find` 的语义逐字相同，
 * 不是等价重构之外的行为改动。
 */
export function libraryIndexOf(rows: readonly LibraryRow[]): LibraryIndex {
  const index = new Map<string, LibraryRow>();
  for (const row of rows) {
    if (!index.has(row.id)) {
      index.set(row.id, row);
    }
  }
  return index;
}

/**
 * 查一件产物；**查不到就现造一条只有标识的**。
 *
 * 造而不是抛：这一路来自"用户点了转录里的一行"，而那一行可能来自实时帧、
 * 资料库那一份却还没到（或者已经被上限截掉）。此时仍然要能把取件那一步走下去，
 * 元数据缺一点，好过点了没反应。
 */
export function libraryItemOf(id: string, index: LibraryIndex): LibraryRow {
  return (
    index.get(id) ?? {
      id,
      name: id,
      kind: 'other',
      status: 'available',
      bytes: 0,
      createdAt: 0,
      mediaType: 'application/octet-stream',
      sessionId: '',
    }
  );
}
