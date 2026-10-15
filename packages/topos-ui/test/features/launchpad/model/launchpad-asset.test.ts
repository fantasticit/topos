import { describe, expect, it } from 'vitest';

import { matchingAssets, type LaunchpadAsset } from '@/features/launchpad/model/launchpad-asset.js';

const assets: readonly LaunchpadAsset[] = [
  {
    kind: 'opaque-extension',
    id: 'research-guide',
    workspaceId: 'w1',
    displayName: '研究指南',
    summary: '检索与引用来源',
  },
];

describe('launchpad 资产过滤', () => {
  it('透传插件声明的不透明类型，并按名称或摘要搜索', () => {
    expect(matchingAssets(assets, '指南')).toEqual(assets);
    expect(matchingAssets(assets, '来源')).toEqual(assets);
    expect(matchingAssets(assets, 'missing')).toEqual([]);
    expect(assets[0]?.kind).toBe('opaque-extension');
  });
});
