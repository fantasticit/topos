import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * design.md D4：运行时任何地方不得直接写盘，一切持久化经 store 接缝。
 * ESLint 的 no-restricted-imports 管静态 import，这里对**真实源码树**再扫一遍，
 * 顺带覆盖 ESLint 规则够不着的动态 `import()` 与 `require()`。
 *
 * 豁免区恰好两个运行时目录，且职责不同：`store/local/` 落盘，`node/` 做路径解析等
 * Node 内置能力的适配；另有非运行时的 `testing/` 夹具目录。把后者并进前者会让"store 是唯一碰盘的地方"变成谎话。
 */
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');
// `testing/` 是测试夹具（建临时目录、写盘），不是运行时；它进不了产线由
// test/package/testing-surface.test.ts 守，这里只是不把它当运行时去查。
const exemptDirs = [path.join('store', 'local'), 'node', 'testing'];

/** 静态 import / 动态 import / require 三种形态一网打尽。 */
const FS_REFERENCE = /(?:from|import|require)\s*\(?\s*['"](?:node:)?fs(?:\/promises)?['"]/;

async function listSourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return listSourceFiles(full);
      }
      return entry.name.endsWith('.ts') ? [full] : [];
    }),
  );
  return files.flat();
}

describe('store 接缝边界', () => {
  it('src/ 下只有 store/local/ 与 node/ 直接引用文件系统', async () => {
    const files = await listSourceFiles(srcRoot);
    const offenders: string[] = [];

    for (const file of files) {
      const relative = path.relative(srcRoot, file);
      if (exemptDirs.some((exempt) => relative.startsWith(exempt))) {
        continue;
      }
      if (FS_REFERENCE.test(await readFile(file, 'utf8'))) {
        offenders.push(relative);
      }
    }

    expect(offenders).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
  });

  it('豁免目录不是空头支票：本地实现确实在这里，且确实直接用了文件系统', async () => {
    const files = await listSourceFiles(path.join(srcRoot, 'store', 'local'));
    const sources = await Promise.all(files.map((file) => readFile(file, 'utf8')));

    expect(files.map((file) => path.basename(file))).toContain('event-store.ts');
    expect(sources.some((source) => FS_REFERENCE.test(source))).toBe(true);
  });

  it('node 适配层同理：它存在的全部意义就是集中承接 node 内置模块', async () => {
    const files = await listSourceFiles(path.join(srcRoot, 'node'));
    const sources = await Promise.all(files.map((file) => readFile(file, 'utf8')));

    expect(files.map((file) => path.basename(file))).toContain('path-resolver.ts');
    expect(sources.some((source) => FS_REFERENCE.test(source))).toBe(true);
  });
});
