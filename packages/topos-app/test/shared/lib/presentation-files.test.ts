/**
 * 文件块（U14）的防御性解码：线上来的文件清单一律不可信。
 *
 * 守四条：文件块不进卡片正文、上限截断、未知字段丢弃、读不出的条目整条丢弃。
 */
import { describe, expect, it } from 'vitest';

import { presentationOf } from '@/shared/lib/presentation.js';

function filesOf(raw: unknown) {
  return presentationOf({ title: '合成', blocks: raw })?.files;
}

describe('文件块解码', () => {
  it('文件块收成文件清单，不留在卡片正文块里', () => {
    const view = presentationOf({
      title: '合成',
      blocks: [
        { kind: 'text', text: '说明' },
        { kind: 'files', files: [{ id: 'f1', name: 'a.txt', bytes: 3 }] },
      ],
    });

    expect(view?.blocks.map((block) => block.kind)).toEqual(['text']);
    expect(view?.files).toEqual([{ id: 'f1', name: 'a.txt', bytes: 3 }]);
  });

  it('没有文件块时不带文件清单', () => {
    expect(presentationOf({ title: '合成' })?.files).toBeUndefined();
  });

  it('留下认得出的字段，丢掉未知字段', () => {
    expect(
      filesOf([
        {
          kind: 'files',
          files: [
            {
              id: 'f2',
              name: 'b.png',
              bytes: 9,
              mediaType: 'image/png',
              locator: 'opaque://f2',
              status: 'superseded',
              replaces: 'f1',
              url: 'http://127.0.0.1/b.png',
            },
          ],
        },
      ]),
    ).toEqual([
      {
        id: 'f2',
        name: 'b.png',
        bytes: 9,
        mediaType: 'image/png',
        locator: 'opaque://f2',
        status: 'superseded',
        replaces: 'f1',
      },
    ]);
  });

  it('缺标识或名称的整条丢弃，非法大小、状态与取代目标只丢那一格', () => {
    expect(
      filesOf([
        {
          kind: 'files',
          files: [
            { name: 'no-id' },
            { id: 'no-name' },
            { id: 'f3', name: 'c', bytes: -1, status: 'deleted', replaces: '' },
          ],
        },
      ]),
    ).toEqual([{ id: 'f3', name: 'c' }]);
  });

  it('一块里的文件多到能卡死界面时截断', () => {
    const many = Array.from({ length: 80 }, (_, index) => ({
      id: `f${String(index)}`,
      name: `${String(index)}.txt`,
    }));

    expect(filesOf([{ kind: 'files', files: many }])).toHaveLength(50);
  });

  it('多个文件块按出现顺序合并', () => {
    expect(
      filesOf([
        { kind: 'files', files: [{ id: 'a', name: 'a' }] },
        { kind: 'files', files: [{ id: 'b', name: 'b' }] },
      ])?.map((file) => file.id),
    ).toEqual(['a', 'b']);
  });
});
