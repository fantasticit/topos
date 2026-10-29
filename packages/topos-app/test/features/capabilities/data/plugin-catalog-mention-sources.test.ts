import { describe, expect, it } from 'vitest';

import { catalogMentionSourcesOf } from '@/features/capabilities/data/plugin-catalog-mention-sources.js';

describe('插件目录的输入框候选来源', () => {
  it('保留置前与已登记的图像读取方法，拒绝越权方法', () => {
    const source = {
      id: 'items',
      title: '候选',
      list: 'items.list',
      trigger: 'slash',
      mentionKind: 'item',
      placement: 'leading',
      imageRead: 'items.image',
    };
    expect(catalogMentionSourcesOf([source], ['items.list', 'items.image'])).toEqual([source]);
    expect(catalogMentionSourcesOf([source], ['items.list'])).toEqual([]);
  });
  it('保留斜杠触发和引用种类，并拒绝未登记的方法', () => {
    const sources = catalogMentionSourcesOf(
      [
        {
          id: 'guides',
          title: '指引',
          list: 'guides.list',
          trigger: 'slash',
          mentionKind: 'guide',
        },
        {
          id: 'foreign',
          title: '其它',
          list: 'foreign.list',
          trigger: 'slash',
          mentionKind: 'guide',
        },
      ],
      ['guides.list'],
    );
    expect(sources).toEqual([
      { id: 'guides', title: '指引', list: 'guides.list', trigger: 'slash', mentionKind: 'guide' },
    ]);
  });
});
