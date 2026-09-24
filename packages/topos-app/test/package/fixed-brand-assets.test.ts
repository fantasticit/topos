import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const assetRoot = path.join(repositoryRoot, 'openspec/changes/topos-xiaoda-brand-pet/assets');

const FIXED_BRAND_ASSETS = {
  'xiaoda-brand-app-icon-master.png':
    'f8ec950a000a7e35ca4272bd1d029ffc5bca74c6a7b7422e996a0192b3c6974b',
  'xiaoda-brand-lockup-master.png':
    'bd273d59bcb493f132c540ab1e621dc715854db19b68641f6a4ab3d5b203597f',
  'xiaoda-brand-mark-master.png':
    '1c19fc392fd10e1fa1b2c123292caf55e8fb8982e2ac462a48b6833ae461ce6b',
} as const;

describe('固定品牌母版', () => {
  it.each(Object.entries(FIXED_BRAND_ASSETS))('%s 保持用户确认的原图', (name, checksum) => {
    const actual = createHash('sha256')
      .update(readFileSync(path.join(assetRoot, name)))
      .digest('hex');

    expect(actual).toBe(checksum);
  });
});
