/**
 * **按标识查一件产物走表，不扫整份数组。**
 *
 * 从前两处各写了一遍 `library.find((item) => item.id === id)`，挂在"点开一件产物"
 * 这个动作上——每点一次把整张表扫一遍。实测那张表有 61,094 行。
 *
 * 判据落在**语义等价**上，而不是"快了多少"：同标识取先到的那条（`find` 的语义）、
 * 查不到时给一条只有标识的兜底行（那条路来自"实时帧到了、资料库那一份还没到"）。
 */
import { describe, expect, it } from 'vitest';

import { libraryIndexOf, libraryItemOf } from '@/features/library/model/library-index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

function rowOf(id: string, name: string): LibraryRow {
  return {
    id,
    name,
    kind: 'document',
    status: 'available',
    bytes: 1,
    createdAt: 1,
    mediaType: 'text/markdown',
    sessionId: 's1',
  };
}

describe('产物索引', () => {
  it('按标识取回的是那一整行，不是一条兜底', () => {
    const index = libraryIndexOf([rowOf('a1', '甲.md'), rowOf('a2', '乙.md')]);

    expect(libraryItemOf('a2', index).name).toBe('乙.md');
  });

  it('同一个标识出现两次时先到的那条优先——与从前 find 的语义逐字相同', () => {
    const index = libraryIndexOf([rowOf('a1', '先到.md'), rowOf('a1', '后到.md')]);

    expect(libraryItemOf('a1', index).name).toBe('先到.md');
  });

  it('查不到就给一条只有标识的行，而不是抛：那一路仍要能把取件走下去', () => {
    const index = libraryIndexOf([rowOf('a1', '甲.md')]);

    const fallback = libraryItemOf('缺席', index);

    expect([fallback.id, fallback.name, fallback.bytes]).toEqual(['缺席', '缺席', 0]);
  });
});
