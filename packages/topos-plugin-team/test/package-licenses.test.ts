/**
 * 本插件界面与清单内嵌的品牌图随插件包分发，许可文件必须同包随行（`package.json#files`），且逐家写明来源。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const PACKAGE_ROOT = path.resolve(import.meta.dirname, '..');
const BRAND_NAMES = ['Claude', 'OpenAI', 'Gemini'] as const;

describe('品牌资源许可随插件包分发', () => {
  it('许可文件列入 package.json#files', () => {
    const manifest = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8')) as {
      readonly files: readonly string[];
    };
    expect(manifest.files).toContain('licenses');
  });

  it('每一家内嵌标志都在许可文件里写明来源', () => {
    const license = readFileSync(
      path.join(PACKAGE_ROOT, 'licenses', 'agent-product-icons.txt'),
      'utf8',
    );
    for (const name of BRAND_NAMES) {
      expect(license, name).toContain(name);
    }
  });
});
