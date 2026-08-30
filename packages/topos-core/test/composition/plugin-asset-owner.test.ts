import { describe, expect, it } from 'vitest';
import { resolvePluginAssetOwner } from '@/composition/plugin-asset-owner.js';

describe('资产选择的声明式归属', () => {
  const capabilities = [
    {
      pluginId: '@topos/owner',
      contribution: { id: 'feature', requires: [], assetKinds: ['fixture'] },
    },
  ];
  it('新provider与历史kind得到相同归属，关闭、缺失与多认领都拒绝', () => {
    const enabled = new Set(['feature']);
    expect(
      resolvePluginAssetOwner({ kind: 'fixture', id: 'chosen' }, capabilities, enabled),
    ).toMatchObject({ provider: '@topos/owner' });
    expect(
      resolvePluginAssetOwner(
        { kind: 'fixture', id: 'chosen', provider: '@topos/owner' },
        capabilities,
        enabled,
      ),
    ).toMatchObject({ provider: '@topos/owner' });
    expect(() =>
      resolvePluginAssetOwner({ kind: 'fixture', id: 'chosen' }, capabilities, new Set()),
    ).toThrowError(expect.objectContaining({ code: 'ASSET_PROVIDER_DISABLED' }));
    expect(() =>
      resolvePluginAssetOwner({ kind: 'unknown', id: 'chosen' }, capabilities, enabled),
    ).toThrowError(expect.objectContaining({ code: 'ASSET_PROVIDER_MISSING' }));
    expect(() =>
      resolvePluginAssetOwner(
        { kind: 'unknown', id: 'chosen', provider: '@topos/owner' },
        capabilities,
        enabled,
      ),
    ).toThrowError(expect.objectContaining({ code: 'ASSET_PROVIDER_MISSING' }));
    expect(() =>
      resolvePluginAssetOwner(
        { kind: 'fixture', id: 'chosen' },
        [
          ...capabilities,
          {
            pluginId: '@topos/other',
            contribution: { id: 'other', requires: [], assetKinds: ['fixture'] },
          },
        ],
        enabled,
      ),
    ).toThrowError(expect.objectContaining({ code: 'ASSET_PROVIDER_CONFLICT' }));
  });
});
