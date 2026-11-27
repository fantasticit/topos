import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateWorkspaceBundledPluginCatalog } from '@topos/plugin-runtime';

const root = path.resolve(import.meta.dirname, '../../../..');
describe('真实发行策略', () => {
  it.each(['desktop', 'cli'])('%s 的完整发行目录可以解析全部依赖', async (profile) => {
    const policy = await readFile(
      path.join(root, 'distribution/topos-plugin-bundles.json'),
      'utf8',
    );
    const catalog = await generateWorkspaceBundledPluginCatalog(root, policy, profile);
    const selected = JSON.parse(policy).profiles[profile].plugins as { package: string }[];
    expect(catalog.entries.map((entry) => entry.manifest.id).sort()).toEqual(
      selected.map((entry) => entry.package).sort(),
    );
  });
});
