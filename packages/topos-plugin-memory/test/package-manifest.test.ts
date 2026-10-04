import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, it } from 'vitest';

it('记忆把工作项执行器声明为可选依赖，缺席时仍可降级激活', async () => {
  const manifest = JSON.parse(await readFile(path.join(process.cwd(), 'package.json'), 'utf8')) as {
    readonly toposPlugin: {
      readonly capability: {
        readonly dependencies: readonly unknown[];
        readonly requires: readonly string[];
      };
      readonly declares: {
        readonly consumedSlots: readonly { readonly id: string }[];
      };
    };
  };

  expect(manifest.toposPlugin.capability.dependencies).toEqual([
    { id: '@topos/plugin-work', range: '^0.0.1', required: false },
  ]);
  expect(manifest.toposPlugin.capability.requires).toEqual([]);
  expect(manifest.toposPlugin.declares.consumedSlots).toEqual([
    { id: '@topos/plugin-work.executors' },
  ]);
});
