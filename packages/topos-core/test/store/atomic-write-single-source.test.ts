/**
 * **原子替换全仓只有一处实现。**
 *
 * 这条用例存在，是因为它守的那件事**测不出来**：原子性只在崩溃与掉电时可观测，
 * 而单元测试里 `writeFile` 与「临时文件 + fsync + rename」的**可见结果完全相同**。
 * 实测确认过：把 `node/expert-source.ts` 的写入换成 `writeFile` 截断覆写，
 * 那一档九条用例一条都不红。
 *
 * 断言写不出来的时候，正确反应不是放宽它，是**换一层去断言**。这里断言的是结构：
 * 落配置文件的地方都走同一个 `writeFileAtomic`，没有第二份实现。两份实现里迟早
 * 有一份漏掉 `fsync`——而漏掉的那一份在掉电时留下一个名字换好了、内容还在页缓存里
 * 的空文件，那是一份半截的 `TEAM.md`（团长与成员的界线当场消失）或半截的
 * `workspace.json`（整个工作区打不开）。
 *
 * **不是禁止全仓用 `writeFile`**：写工作区里的普通文件、写产物、写日志段都该用它，
 * 那些东西坏一行还能续写。名单只列"配置类小文档"那几个写入点。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * 落「配置类小文档」的写入点。加一个新的到这张名单里之前先问：它坏一半之后，
 * 是能续写、还是整份打不开？后者就必须走原子替换。
 */
const CONFIG_WRITERS = [
  'src/store/local/doc-store.ts',
  // 专家配置：写坏一半就是一份 JSON 读不回来，而引用它的成员当场起不来——
  // 与半截的 `TEAM.md` 同一档，不是"坏一行还能续写"的那种文件。
  'src/node/expert-source.ts',
];

/** 截断式覆写的两种写法。用它们的那一刻，原子性就没了。 */
const TRUNCATING_WRITES = [/\bwriteFile\s*\(/, /\bcreateWriteStream\s*\(/];

async function sourceOf(relative: string): Promise<string> {
  return readFile(path.join(packageRoot, relative), 'utf8');
}

describe('原子替换只有一处实现', () => {
  it('落配置的写入点都调 writeFileAtomic，没有一个自己 writeFile', async () => {
    for (const relative of CONFIG_WRITERS) {
      const source = await sourceOf(relative);

      expect(source, `${relative} 应当走 writeFileAtomic`).toContain('writeFileAtomic');
      for (const pattern of TRUNCATING_WRITES) {
        expect(
          pattern.test(source),
          `${relative} 里出现了截断式写入（${String(pattern)}）——原子性当场没了`,
        ).toBe(false);
      }
    }
  });

  it('临时文件 + fsync + rename 这三步只在 atomic-write.ts 里出现一次', async () => {
    const source = await sourceOf('src/store/local/atomic-write.ts');

    // 三步缺一不可：少了 fsync，rename 只保证"要么旧要么新"，不保证新内容已落到介质。
    expect([
      source.includes('.tmp'),
      source.includes('.sync()'),
      source.includes('rename('),
    ]).toEqual([true, true, true]);

    for (const relative of CONFIG_WRITERS) {
      // 调用方一个字都不该重复这三步——重复即第二份实现。
      expect((await sourceOf(relative)).includes('rename(')).toBe(false);
    }
  });
});
