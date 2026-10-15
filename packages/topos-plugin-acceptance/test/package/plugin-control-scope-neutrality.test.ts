import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const GENERIC_PRODUCTION_FILES = [
  'packages/topos-plugin-node-api/src/index.ts',
  'packages/topos-host/src/plugin-platform-context.ts',
  'packages/topos-host/src/plugin-call-rpc.ts',
] as const;

describe('plugin.call scope-bound access 的领域中立性', () => {
  it('公共接口与 Host broker 不得保存具体 owner 字节', async () => {
    const matches: string[] = [];
    for (const relative of GENERIC_PRODUCTION_FILES) {
      const source = await readFile(path.join(ROOT, relative), 'utf8');
      if (/external[-_. ]?agent|ExternalAgent|topos_plugin_external_agent/iu.test(source)) {
        matches.push(relative);
      }
    }

    expect(matches).toEqual([]);
  });
});
