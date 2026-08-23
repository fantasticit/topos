/**
 * 本包的**词汇表是不是真话**：`WIKI_ERROR_CODES` 里的每一档，都有一处真的构造它。
 *
 * 这条用例守的是一笔真账。闭集里从前挂着三档，其中两档**零生产构造点**：
 *
 *  - `raw-exists`（"往 `raw/` 写一个已经存在的名字就拒绝"）——**那条裁决已经换了做法**，
 *    `landSource` 改成落在带序号的新名字上，不再拒绝。这一档在说一件不再发生的事，
 *    而"覆盖保护"看上去像是由它兑现的。已删。
 *  - `not-initialized`——行为在，但走的是一句写死的 `toolFailure('invalid-input', …)`，
 *    绕开了闭集。于是改 `WIKI_ERROR_TO_TOOL` 对模型看到的东西没有任何影响。已接上。
 *
 * 两档的失效形态相同、且都无声：闭集是"唯一真相"，留着假档位会让下一个人以为某件事
 * 的保护走的是它。因此判据落在**构造点在不在**，而不是"这个类型编译得过"——
 * 类型永远编译得过，那正是问题所在。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { WIKI_ERROR_CODES } from '@/types';

import { cleanupFixtures, initialized, makeFixture } from './support/tools';

afterEach(cleanupFixtures);

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
/** 声明闭集的那个文件自己不算构造点——自产自销正是要逮的形态。 */
const DECLARATION = 'types.ts';

function productionSources(): readonly string[] {
  return readdirSync(srcRoot)
    .filter((entry) => entry.endsWith('.ts') && entry !== DECLARATION)
    .map((entry) => readFileSync(path.join(srcRoot, entry), 'utf8'));
}

/**
 * 一档有没有构造点。**只认两种真入口**：`new WikiError('<码>'` 与 `wikiFailure('<码>'`。
 *
 * 不做宽松的"这个字符串在源码里出现过"——注释里提一句它就能把判据蹭过去，
 * 而这条用例要逮的恰恰是"注释写得很清楚、代码里一处都没有"。
 */
function hasConstructionSite(code: string, sources: readonly string[]): boolean {
  const call = new RegExp(`(?:new WikiError|wikiFailure)\\(\\s*'${code}'`);
  return sources.some((text) => call.test(text));
}

describe('错误码闭集：每一档都在说一件真的会发生的事', () => {
  it('生产代码里没有一档是构造不出来的', () => {
    const sources = productionSources();

    const orphans = WIKI_ERROR_CODES.filter((code) => !hasConstructionSite(code, sources));

    expect(orphans).toEqual([]);
  });

  /**
   * **`not-initialized` 那一档真的接在模型看得到的那条路上。**
   *
   * 判据是"它与另一档共用的那个映射说了算"，落在两件工具返回的 `code` 上——
   * 把 `wikiFailure` 换回一句写死的 `toolFailure`，构造点那条用例会红；
   * 把它接到别的档位上，这一条会红。两条各守一半。
   */
  it('还没建立知识库时，wiki_ingest 与 wiki_organize 都按闭集里那一档回话', async () => {
    const wiki = makeFixture('closed-set-uninitialized');

    const ingest = await wiki
      .tool('wiki_ingest')
      .execute({ content: '正文', title: '一份源' }, wiki.ctx);
    const organize = await wiki.tool('wiki_organize').execute({}, wiki.ctx);

    // 两件工具同一档，同一个码——分叉的话模型会以为其中一条路还有救。
    expect(ingest.code).toBe('invalid-input');
    expect(organize.code).toBe(ingest.code);
    expect(wiki.exists('wiki')).toBe(false);
  });

  /**
   * **覆盖保护走的不是一个错误码，是改名。** 这一条钉住撤掉 `raw-exists` 的前提：
   * 撞名不是失败，它落在带序号的新名字上，而原来那一份一个字节都不动。
   */
  it('撞名的源不报错也不覆盖：它落在一个新名字上，旧的原样在', async () => {
    const wiki = await initialized('closed-set-clash');
    const ingest = wiki.tool('wiki_ingest');

    const first = await ingest.execute({ content: '第一份', title: '同一个标题' }, wiki.ctx);
    const second = await ingest.execute({ content: '第二份', title: '同一个标题' }, wiki.ctx);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    // 两份都在盘上，且是两个不同的名字——没有任何一次覆盖，也没有任何一次拒绝。
    expect(wiki.list('wiki/raw')).toHaveLength(2);
  });
});
