import { describe, expect, it } from 'vitest';

import { migrate } from '@/migrate.js';
import { IMAGE_UNDERSTANDING_CONFIG_KEY } from '@/runtime.js';

const TARGET = `/models/bindings/${IMAGE_UNDERSTANDING_CONFIG_KEY}`;

describe('旧图像理解模型绑定迁移', () => {
  it('把 visionId 写入插件拥有的通用绑定键', () => {
    expect(
      migrate({
        sources: { 'legacy-model-binding': { '/models/visionId': 'vision-profile' } },
      }).writes,
    ).toEqual([
      {
        target: { locator: 'doc:config.json', selector: TARGET },
        value: 'vision-profile',
      },
    ]);
  });

  it('新绑定优先，旧字段缺失或为空时均为空操作', () => {
    expect(
      migrate({
        sources: {
          'legacy-model-binding': {
            '/models/visionId': 'old',
            [TARGET]: 'new',
          },
        },
      }).writes,
    ).toEqual([]);
    expect(migrate({ sources: { 'legacy-model-binding': {} } }).writes).toEqual([]);
    expect(
      migrate({ sources: { 'legacy-model-binding': { '/models/visionId': '' } } }).writes,
    ).toEqual([]);
  });
});
