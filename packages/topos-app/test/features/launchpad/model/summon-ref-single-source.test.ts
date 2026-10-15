/**
 * 召唤引用（`SummonRef` / `SummonKind`）在界面源码里只有一份来源（自 `summon-catalog.test.ts`
 * 拆出：目录解析那一半的用例随模块住进 `@topos/ui`，这一半扫的是本包自己的 `src/`）。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * **召唤引用的声明只有一份，界面这一侧一处转出都不留。**
 *
 * 这一节最早是变异检验补出来的：把 `src/summon-catalog.ts` 里那两行转出换回"照抄一份
 * 同形状的声明"，本包 105 条召唤相关的用例与 `tsc --noEmit` **一条都不红**——结构类型
 * 下抄一份仍然处处可换，编译器永远不会提醒。而它一旦漂开，「宿主认得动的 kind」与
 * 「界面召唤得动的 kind」就成了两个答案，中间没有任何一处会报错。
 *
 * 因此判据落在**源码**这一层，那是这条性质唯一有区分力的层。
 *
 * ## 转出已经拆了，因此这三条守的不再是同一件事
 *
 * `summon-catalog.ts` 从前把这两个名字原样转出，界面十六处消费点都从它那儿引。**再导出
 * 站正是副本最容易复发的地方**：一个转出站与一份照抄的声明在所有消费点看来完全同形，
 * 退化的那一刻既没有编译错误也没有运行现象。拆掉之后这一节是三条：
 *
 *  1. **整棵 `src/` 里没有第二份声明**——第四份副本落在同包别的文件里时（这个包两百多个
 *     源文件），后果与转出站自己退化完全一样。
 *  2. **凡是引这两个名字的，引的都是 `@topos/core/protocol`**——它接替了从前那条只读
 *     `summon-catalog.ts` 的「来源不许是裸包名」（裸包名带着 `node:*`，界面拒收），
 *     并且顺带钉住了转出站不许复活：站一旦回来，它的消费点会引到 `./summon-catalog.js`
 *     上，这一条当场点名那些文件。
 *  3. **这道闸真的扫到了文件**。前两条都是"没有命中即绿"，`SRC_ROOT` 一旦漂掉（改目录
 *     布局、挪测试文件）它们双双恒绿，而恒绿的用例比没有用例更坏。
 *
 * 扫整棵树的形态本仓已有成熟样板（`topos-cli` 的 `test/package/layer-boundaries.test.ts`，
 * 以及那几份领域无关跳闸用例）。
 *
 * **判据要求名字后面直接跟着 `=` / `{` / `<` / `extends`**，也就是真的在**声明**它：
 * 光认 `type SummonRef` 会把 `import type { … }` 里的内联写法一并判成副本，于是这一条
 * 会在每个消费点身上恒红——那种用例只会被人删掉。反过来，漏掉 `extends` 的那一版
 * （本轮之前就是）让 `interface SummonRef extends Foo {` 这种副本整个走了过去。
 */
describe('召唤引用的声明只有一份', () => {
  it('整棵 src/ 里没有第二份 SummonRef / SummonKind 声明', async () => {
    expect(await srcFilesMatching(SUMMON_DECLARATION)).toEqual([]);
  });

  it('整棵 src/ 里引这两个名字都引协议层，没有第二个来源', async () => {
    expect(await summonImportSources()).toEqual(['@topos/core/protocol']);
  });

  it('这道闸真的扫到了 src/——扫空的那一版上面两条会双双恒绿', async () => {
    expect(await scannedSrcFiles()).toContain('features/launchpad/model/summon-catalog.ts');
  });
});

/** 真正在声明这两个名字的那种写法；内联类型导入不算。 */
const SUMMON_DECLARATION = /\b(?:interface|type)\s+Summon(?:Ref|Kind)\b\s*(?:extends\b|[=<{])/;

/** 引这两个名字的那种写法，捕获它的来源。 */
const SUMMON_IMPORT =
  /import\s+(?:type\s+)?\{[^}]*\bSummon(?:Ref|Kind)\b[^}]*\}\s+from\s+'([^']+)'/g;

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../src');

async function typeScriptFilesUnder(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return typeScriptFilesUnder(full);
      }
      return /\.tsx?$/.test(entry.name) ? [full] : [];
    }),
  );
  return nested.flat();
}

async function scannedSrcFiles(): Promise<readonly string[]> {
  const files = await typeScriptFilesUnder(SRC_ROOT);
  return files.map((one) => path.relative(SRC_ROOT, one).split(path.sep).join('/'));
}

/** 交回**文件名**而不是一个布尔：红的时候要一眼看得出第四份副本落在哪儿。 */
async function srcFilesMatching(pattern: RegExp): Promise<readonly string[]> {
  const files = await typeScriptFilesUnder(SRC_ROOT);
  const hits = await Promise.all(
    files.map(async (file) =>
      pattern.test(await readFile(file, 'utf8')) ? [path.relative(SRC_ROOT, file)] : [],
    ),
  );
  return hits.flat();
}

/** 整棵 `src/` 里这两个名字的来源去重。**空表也是失败**：那说明一处都没扫到。 */
async function summonImportSources(): Promise<readonly string[]> {
  const files = await typeScriptFilesUnder(SRC_ROOT);
  const sources = await Promise.all(
    files.map(async (file) =>
      [...(await readFile(file, 'utf8')).matchAll(SUMMON_IMPORT)].map((one) => one[1] as string),
    ),
  );
  return [...new Set(sources.flat())].sort();
}
