/**
 * 本插件界面内嵌的品牌图随插件包分发，许可文件必须同包随行（`package.json#files`），且逐家写明来源。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { EXTERNAL_PROVIDER_ICONS } from '@/surface/shared/provider-brand-icons.js';

const PACKAGE_ROOT = path.resolve(import.meta.dirname, '..');
const BRAND_NAMES: Readonly<Record<keyof typeof EXTERNAL_PROVIDER_ICONS, string>> = {
  antigravity: 'Antigravity',
  codex: 'OpenAI',
  claude: 'Claude',
  gemini: 'Gemini',
};

describe('品牌资源许可随插件包分发', () => {
  it('许可文件列入 package.json#files', () => {
    const manifest = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8')) as {
      readonly files: readonly string[];
    };
    expect(manifest.files).toContain('licenses');
  });

  it('界面里每一家内嵌标志都在许可文件里写明来源', () => {
    const license = readFileSync(
      path.join(PACKAGE_ROOT, 'licenses', 'agent-product-icons.txt'),
      'utf8',
    );
    for (const provider of Object.keys(EXTERNAL_PROVIDER_ICONS)) {
      expect(license, provider).toContain(BRAND_NAMES[provider as keyof typeof BRAND_NAMES]);
    }
  });
});
