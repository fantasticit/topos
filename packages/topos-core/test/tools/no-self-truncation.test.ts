/**
 * tasks 1.6：**工具自己不截断**——防的是回潮。
 *
 * 把截断挪到 `tools.post-execute` 之后，任何一个工具里再冒出一道自己的截断，
 * 都会让「卸载溢出策略 → 输出原样进上下文」这条承诺变成谎话，而且**没有任何用例
 * 会因此变红**：两道截断叠在一起，输出照样是被截断的样子。
 *
 * 所以这条只能靠扫源码树来守。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const toolsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/tools');

/** 截断实现的两个入口。工具引用其中任何一个，就是在自己截断。 */
const FORBIDDEN = [
  'store/spill.js',
  'TRUNCATION_MARKER',
  'previewOf',
  'truncatedHeadOf',
  'spillText',
];

async function sourceFiles(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return sourceFiles(full);
      }
      return entry.name.endsWith('.ts') ? [full] : [];
    }),
  );
  return nested.flat();
}

describe('工具面不含任何自己的截断实现', () => {
  it('src/tools/ 下没有一个文件碰截断', async () => {
    const files = await sourceFiles(toolsRoot);
    // 空列表会让本用例恒真——那正是审计类用例最常见的失效方式。
    expect(files.length).toBeGreaterThan(5);

    const offenders: string[] = [];
    for (const file of files) {
      const source = await readFile(file, 'utf8');
      const hit = FORBIDDEN.filter((needle) => source.includes(needle));
      if (hit.length > 0) {
        offenders.push(`${path.relative(toolsRoot, file)}：${hit.join('、')}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
