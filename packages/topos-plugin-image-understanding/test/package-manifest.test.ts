import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, it } from 'vitest';

it('图像理解只通过清单声明 Wiki 可选 slot，不形成 npm 静态依赖', async () => {
  const manifest = JSON.parse(await readFile(path.join(process.cwd(), 'package.json'), 'utf8')) as {
    readonly dependencies: Readonly<Record<string, string>>;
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
    { id: '@topos/plugin-wiki', range: '^0.0.1', required: false },
  ]);
  expect(manifest.toposPlugin.capability.requires).toEqual([]);
  expect(manifest.toposPlugin.declares.consumedSlots).toEqual([
    { id: '@topos/plugin-wiki.image-understanding' },
  ]);
  expect(manifest.dependencies).not.toHaveProperty('@topos/plugin-wiki');
});
