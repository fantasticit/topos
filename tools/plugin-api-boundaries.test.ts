import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const packageNames = [
  '@topos/plugin-contract',
  '@topos/plugin-node-api',
  '@topos/plugin-runtime',
  '@topos/plugin-ui-api',
] as const;
const allowedDependencies = new Map<string, readonly string[]>([
  ['@topos/plugin-contract', []],
  ['@topos/plugin-node-api', ['@topos/core', '@topos/plugin-contract', 'cross-spawn', 'koffi']],
  ['@topos/plugin-runtime', ['@topos/core', '@topos/plugin-contract', '@topos/plugin-node-api']],
  ['@topos/plugin-ui-api', ['@topos/plugin-contract']],
]);

function packageDirectory(packageName: string): string {
  return path.join(root, 'packages', packageName.replace('@topos/', 'topos-'));
}

function sourceFiles(directory: string): readonly string[] {
  return readdirSync(directory).flatMap((entry) => {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }
    return entry.endsWith('.ts') ? [full] : [];
  });
}

describe('公共插件 API 包依赖方向', () => {
  it.each(packageNames)('%s 只声明设计允许的生产依赖', (packageName) => {
    const packageJson = JSON.parse(
      readFileSync(path.join(packageDirectory(packageName), 'package.json'), 'utf8'),
    ) as { readonly dependencies?: Readonly<Record<string, string>> };

    expect(Object.keys(packageJson.dependencies ?? {}).sort()).toEqual(
      [...(allowedDependencies.get(packageName) ?? [])].sort(),
    );
  });

  it('contract 与 ui-api 的源码不引入 Node、React、core、runtime 或 app', () => {
    const protectedPackages = ['@topos/plugin-contract', '@topos/plugin-ui-api'];
    const forbidden = ['node:', 'react', '@topos/core', '@topos/plugin-runtime', '@topos/app'];
    const offenders = protectedPackages.flatMap((packageName) =>
      sourceFiles(path.join(packageDirectory(packageName), 'src')).flatMap((file) => {
        const text = readFileSync(file, 'utf8');
        const hits = forbidden.filter((word) => text.includes(word));
        return hits.length === 0 ? [] : [`${path.relative(root, file)}: ${hits.join(', ')}`];
      }),
    );

    expect(offenders).toEqual([]);
  });
});
