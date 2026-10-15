import { describe, expect, it } from 'vitest';

import { migrate } from '@/migrate.js';
import { IMAGE_GENERATION_NAMESPACE } from '@/types.js';

const TARGET = `/models/bindings/${IMAGE_GENERATION_NAMESPACE}`;

describe('旧图像生成模型绑定迁移', () => {
  it('把 imageGenId 写入插件拥有的通用绑定键', () => {
    expect(
      migrate({
        sources: {
          'legacy-model-binding': {
            '/models/imageGenId': 'drawing',
            '/models/profiles': [{ id: 'drawing', model: 'gpt-image-1' }],
          },
        },
      }).writes,
    ).toEqual([
      { target: { locator: 'doc:config.json', selector: TARGET }, value: 'drawing' },
      {
        target: {
          locator: 'doc:config.json',
          selector: '/models/migrationClaims/drawing/topos.image-generation',
        },
        value: {
          purpose: 'image-generation',
          inputModalities: ['text'],
          outputModalities: ['image'],
          extensions: { 'topos.image-generation': { legacyRoute: 'images' } },
        },
      },
    ]);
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

  it('Gemini 旧档案声明 chat 图像输出路由', () => {
    expect(
      migrate({
        sources: {
          'legacy-model-binding': {
            [TARGET]: 'gemini',
            '/models/profiles': [{ id: 'gemini', model: 'gemini-2.5-flash-image' }],
          },
        },
      }).writes,
    ).toEqual([
      {
        target: {
          locator: 'doc:config.json',
          selector: '/models/migrationClaims/gemini/topos.image-generation',
        },
        value: {
          purpose: 'chat',
          inputModalities: ['text'],
          outputModalities: ['text', 'image'],
          extensions: { 'topos.image-generation': { legacyRoute: 'chat' } },
        },
      },
    ]);
  });
});
