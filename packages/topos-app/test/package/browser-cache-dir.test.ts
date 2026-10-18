import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TEST_ROOT = path.join(ROOT, 'test');
const SHARED_CACHE_DIR = 'cacheDir: browserTestCacheDir(import.meta.url)';

/**
 * 不走派生目录的用例，写明理由与它自己的那一格。豁免必须仍然命中：那一格字面出现在它的
 * `createServer` 实参里，且不与任何派生目录重名。
 */
const EXEMPT: Readonly<Record<string, { readonly reason: string; readonly cacheDir: string }>> = {
  'test/shared/theme/chrome-alignment.browser.test.ts': {
    reason: '依赖按开发态预构建（NODE_ENV=development），与其余用例的 test 态预构建不可共用',
    cacheDir: "cacheDir: path.join(root, 'node_modules/.vite-chrome-alignment')",
  },
};

function browserTestFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return browserTestFiles(full);
    }
    return entry.name.endsWith('.browser.test.ts') ? [full] : [];
  });
}

/** 每处 `createServer(` 的实参原文（按括号配对截取，足以覆盖本仓的对象字面量写法）。 */
function createServerArguments(source: string): string[] {
  const calls: string[] = [];
  let from = source.indexOf('createServer(');
  while (from >= 0) {
    const open = from + 'createServer'.length;
    let depth = 0;
    let end = open;
    for (; end < source.length; end += 1) {
      if (source[end] === '(') {
        depth += 1;
      } else if (source[end] === ')') {
        depth -= 1;
      }
      if (depth === 0) {
        break;
      }
    }
    calls.push(source.slice(open, end + 1));
    from = source.indexOf('createServer(', end);
  }
  return calls;
}

/**
 * **每个自起 Vite 服务器的浏览器用例都独占一份依赖预构建缓存。**
 *
 * 共用 `node_modules/.vite` 时，配置哈希相同的两份用例会沿用对方按别的页面爬出来的缓存
 * （`optimizeDeps.entries` 不计入哈希），本页懒加载的依赖要到运行中才被发现，Vite 随即
 * 整页重载；重载落在断言读 DOM 的那一刻，用例报 `Execution context was destroyed`
 * （现场见 `openspec/changes/topos-browser-test-vite-cache/proposal.md`）。
 * 断言落在用例**实际传给 `createServer` 的那一格**上，而不是派生函数本身。
 */
describe('浏览器用例的 Vite 缓存目录', () => {
  const servers = browserTestFiles(TEST_ROOT)
    .map((file) => ({ file, rel: path.relative(ROOT, file).split(path.sep).join('/') }))
    .map((entry) => ({ ...entry, calls: createServerArguments(readFileSync(entry.file, 'utf8')) }))
    .filter(({ calls }) => calls.length > 0);

  it('每处 createServer 都传入按用例文件派生的缓存目录，豁免项除外', () => {
    const offenders = servers
      .filter(({ rel }) => EXEMPT[rel] === undefined)
      .filter(({ calls }) => calls.some((call) => !call.includes(SHARED_CACHE_DIR)))
      .map(({ rel }) => rel);

    expect(servers.length).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  it('豁免项仍然命中：它自己的缓存目录字面出现在 createServer 的实参里', () => {
    for (const [rel, exemption] of Object.entries(EXEMPT)) {
      const server = servers.find((entry) => entry.rel === rel);

      expect(server, `${rel} 已不自起服务器，删掉这条豁免`).toBeDefined();
      expect(server?.calls.every((call) => call.includes(exemption.cacheDir))).toBe(true);
      expect(exemption.reason.length).toBeGreaterThan(0);
    }
  });

  it('派生出的缓存目录两两不同，且落在本包的 node_modules 下', () => {
    const dirs = servers
      .filter(({ rel }) => EXEMPT[rel] === undefined)
      .map(({ file }) => browserTestCacheDir(pathToFileURL(file).href));

    expect(new Set(dirs).size).toBe(dirs.length);
    for (const dir of dirs) {
      expect(path.relative(path.join(ROOT, 'node_modules'), dir).startsWith('..')).toBe(false);
    }
  });
});
