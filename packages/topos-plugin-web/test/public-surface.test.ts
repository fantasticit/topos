/**
 * 产线代码的 import 面：`src/` 不用测试专用的 `@core` 别名；第三方依赖只有清单里列的那几样，
 * 且都登记在 `topos.runtimeDependencies` 上（sidecar 铺包按它走，漏登记的包装出去起不来）。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '..');
const srcDir = path.join(packageRoot, 'src');

async function sources(): Promise<readonly { readonly name: string; readonly text: string }[]> {
  const names = (await readdir(srcDir)).filter(
    (name) => name.endsWith('.ts') && !name.endsWith('.d.ts'),
  );
  return Promise.all(
    names.map(async (name) => ({ name, text: await readFile(path.join(srcDir, name), 'utf8') })),
  );
}

describe('产线代码的 import 面', () => {
  it('src/ 一处都不用测试专用的 @core 别名', async () => {
    const files = await sources();

    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((one) => one.text.includes("from '@core")).map((one) => one.name)).toEqual(
      [],
    );
  });

  it('非相对、非 node: 的 import 都在运行时依赖登记里', async () => {
    const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      topos: { runtimeDependencies: string[] };
    };
    const specifiers = (await sources()).flatMap((one) =>
      [...one.text.matchAll(/from\s+'([^']+)'/gu)].map((match) => match[1] ?? ''),
    );
    const packages = new Set(
      specifiers
        .filter((name) => !name.startsWith('.') && !name.startsWith('node:'))
        .map((name) =>
          name.startsWith('@')
            ? name.split('/').slice(0, 2).join('/')
            : (name.split('/')[0] ?? name),
        ),
    );

    expect([...packages].sort()).toEqual([...manifest.topos.runtimeDependencies].sort());
    expect(Object.keys(manifest.dependencies).sort()).toEqual(
      [...manifest.topos.runtimeDependencies].sort(),
    );
  });
});
