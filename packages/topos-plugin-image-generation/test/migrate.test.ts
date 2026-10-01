import { describe, expect, it } from 'vitest';

import { migrate } from '@/migrate.js';
import { IMAGE_GENERATION_NAMESPACE } from '@/types.js';

const TARGET = `/models/bindings/${IMAGE_GENERATION_NAMESPACE}`;

describe('旧图像生成模型绑定迁移', () => {
  it('把 imageGenId 写入插件拥有的通用绑定键', () => {
    expect(
      migrate({ sources: { 'legacy-model-binding': { '/models/imageGenId': 'drawing' } } }).writes,
    ).toEqual([{ target: { locator: 'doc:config.json', selector: TARGET }, value: 'drawing' }]);
  });

  it('新绑定优先，旧字段缺失时为空操作', () => {
    expect(
      migrate({
        sources: {
          'legacy-model-binding': { '/models/imageGenId': 'old', [TARGET]: 'new' },
        },
      }).writes,
    ).toEqual([]);
    expect(migrate({ sources: { 'legacy-model-binding': {} } }).writes).toEqual([]);
  });
});
