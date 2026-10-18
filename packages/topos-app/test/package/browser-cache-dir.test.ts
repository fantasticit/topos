import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TEST_ROOT = path.join(ROOT, 'test');

function browserTestFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return browserTestFiles(full);
    }
    return entry.name.endsWith('.browser.test.ts') ? [full] : [];
  });
}

/**
 * **每个自起 Vite 服务器的浏览器用例都独占一份依赖预构建缓存。**
 *
 * 共用 `node_modules/.vite` 时，配置相同的两份用例会沿用对方按别的页面爬出来的缓存，
 * 本页懒加载的依赖要到运行中才被发现，Vite 随即整页重载；重载落在断言读 DOM 的那一刻，
 * 用例报 `Execution context was destroyed`（现场见 `vitest.browser-cache.ts` 的文件头）。
 * 这里扫源码守两件事：每份都显式给了 `cacheDir`，以及派生出来的目录两两不同。
 */
describe('浏览器用例的 Vite 缓存目录', () => {
  const files = browserTestFiles(TEST_ROOT).filter((file) =>
    readFileSync(file, 'utf8').includes('createServer('),
  );

  it('自起服务器的每份用例都显式指定缓存目录', () => {
    const missing = files
      .filter((file) => !/\bcacheDir:/u.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(ROOT, file));

    expect(files.length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });

  it('按用例文件派生的缓存目录两两不同，且落在本包的 node_modules 下', () => {
    const dirs = files.map((file) => browserTestCacheDir(pathToFileURL(file).href));

    expect(new Set(dirs).size).toBe(files.length);
    for (const dir of dirs) {
      expect(path.relative(path.join(ROOT, 'node_modules'), dir).startsWith('..')).toBe(false);
    }
  });
});
