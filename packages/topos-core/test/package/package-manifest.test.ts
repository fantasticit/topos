import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface Manifest {
  name: string;
  type: string;
  exports: Record<string, { types: string; import: string } | string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const manifest = JSON.parse(
  readFileSync(path.join(packageRoot, 'package.json'), 'utf8'),
) as Manifest;

/** dist 产物路径回推到源码路径：./dist/protocol/index.js → src/protocol/index.ts */
function sourceOf(distPath: string): string {
  return path.join(packageRoot, distPath.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'));
}

describe('包骨架', () => {
  it('包名与模块类型固定为 @topos/core 的 ESM 包', () => {
    expect(manifest.name).toBe('@topos/core');
    expect(manifest.type).toBe('module');
  });

  it('导出双入口：运行时 . 与零依赖的 ./protocol', () => {
    expect(Object.keys(manifest.exports)).toContain('.');
    expect(Object.keys(manifest.exports)).toContain('./protocol');
  });

  it.each(['.', './protocol'])('入口 %s 同时声明 types 与 import，且源文件存在', (entry) => {
    const target = manifest.exports[entry];

    expect(typeof target).toBe('object');
    if (typeof target !== 'object') {
      return;
    }
    expect(target.import.endsWith('.js')).toBe(true);
    expect(target.types.endsWith('.d.ts')).toBe(true);
    expect(existsSync(sourceOf(target.import))).toBe(true);
  });
});
