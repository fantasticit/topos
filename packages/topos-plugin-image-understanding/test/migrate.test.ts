import { describe, expect, it } from 'vitest';

import { migrate } from '@/migrate.js';
import { IMAGE_UNDERSTANDING_CONFIG_KEY } from '@/runtime.js';

const TARGET = `/models/bindings/${IMAGE_UNDERSTANDING_CONFIG_KEY}`;

describe('旧图像理解模型绑定迁移', () => {
  it('把 visionId 写入插件拥有的通用绑定键', () => {
    expect(
      migrate({
        sources: {
          'legacy-model-binding': {
            '/models/visionId': 'vision-profile',
            '/models/profiles': [{ id: 'vision-profile', model: 'vision' }],
          },
        },
      }).writes,
    ).toEqual([
      {
        target: { locator: 'doc:config.json', selector: TARGET },
        value: 'vision-profile',
      },
      {
        target: {
          locator: 'doc:config.json',
          selector: '/models/migrationClaims/vision-profile/topos.image-understanding',
        },
        value: {
          purpose: 'chat',
          inputModalities: ['text', 'image'],
          outputModalities: ['text'],
        },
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
            '/models/profiles': [{ id: 'new', purpose: 'chat' }],
          },
        },
      }).writes,
    ).toEqual([]);
    expect(migrate({ sources: { 'legacy-model-binding': {} } }).writes).toEqual([]);
    expect(
      migrate({ sources: { 'legacy-model-binding': { '/models/visionId': '' } } }).writes,
    ).toEqual([]);
  });

  it('为既有通用绑定补充旧档案 claim，并转义动态 JSON Pointer', () => {
    expect(
      migrate({
        sources: {
          'legacy-model-binding': {
            [TARGET]: 'folder/image~1',
            '/models/profiles': [{ id: 'folder/image~1', model: 'vision' }],
          },
        },
      }).writes,
    ).toEqual([
      {
        target: {
          locator: 'doc:config.json',
          selector: '/models/migrationClaims/folder~1image~01/topos.image-understanding',
        },
        value: {
          purpose: 'chat',
          inputModalities: ['text', 'image'],
          outputModalities: ['text'],
        },
      },
    ]);
  });
});
