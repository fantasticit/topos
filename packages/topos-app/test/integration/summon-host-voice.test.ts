/**
 * **召唤那几屏不许以宿主的口吻断言用户的机器缺东西。**
 *
 * 用户的原话：「不要在界面上展示：『本机没有 xxx』。严格按照 expert.json 的指示展示」。
 *
 * 被删掉的那一句是 `SummonPicker` 空态里的「这台机器上还没有装得下的专家包。」，
 * 它有两个毛病，第二个更要命：
 *
 *  1. 那一格**同时是搜索没命中的落点**——一句讲装机情况的话在那时是假的；
 *  2. 界面根本没资格下这个结论：目录取失败、工作区还没落位、能力块关着、宿主没连上，
 *     屏幕上全都长同一个样，而这句话把其中任意一种说成了"你没装"。
 *
 * 判据是**源码里的词**而不是渲染出来的文案：渲染那一条只盖得住今天走得到的那条空态，
 * 而下一处空态换个地方长出来时它照样绿。**注释放行**——那几句正是在解释为什么不许
 * 这么写，扫描前先把注释剥掉。
 *
 * 这条**不禁止一切提缺失的话**：宿主拒绝时那句 `SUMMON_NEEDS_CAPABILITY`（「请先把
 * 那一块打开」）明说了下一步该做什么，它是可行动的提示，且由宿主给出、界面原样转述。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

/**
 * 召唤在界面上占的那几个文件。**按名字扫出来，不写死一张表。**
 *
 * 上一版是硬编码的七个文件名，而头上那句注释写着「列全，不靠"改哪个扫哪个"」——
 * 两件事对不上：**一张手写的表恰恰就是"改哪个扫哪个"**，下一个 `SummonXxx.tsx`
 * 加进来时不会有任何一处提醒把它补进表里，而那个新文件正是最可能新写一句
 * 「这台机器上还没有……」的地方。
 *
 * 只收 `.ts` / `.tsx`：`summon.module.css` 里没有会被用户读到的句子。
 */
function summonFiles(): readonly string[] {
  return readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((name) => /summon/iu.test(name) && /\.tsx?$/u.test(name))
    .sort();
}

/** 以宿主口吻讲缺失的说法。**这几个词一旦进了会被用户读到的位置就是违规**。 */
const HOST_VOICE = /这台机器|本机|一个都没(有)?装/u;

/** 剥掉注释：那里正在解释为什么不许这么写，不是要展示给用户的字。 */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '');
}

describe('召唤空态不替宿主讲「本机没有」', () => {
  it('召唤那几个文件的可见文本里没有以宿主口吻讲缺失的说法', () => {
    const scanned = summonFiles();
    const offenders = scanned.filter((name) =>
      HOST_VOICE.test(withoutComments(readFileSync(path.join(SRC, name), 'utf8'))),
    );

    expect(offenders).toEqual([]);
    // 扫到的文件数不能塌到零：glob 一旦失配，上面那条断言在空表上恒真。
    expect(scanned.length).toBeGreaterThan(0);
  });

  /**
   * **先证明这把尺子量得出东西。** 只有上面那条的话，正则写错一个字（或者哪天被
   * 改成永不命中）它照样绿——而那正是这类"扫源码"用例最常见的死法。
   */
  it('这把尺子真的认得出那句被删掉的话', () => {
    expect(HOST_VOICE.test('这台机器上还没有装得下的专家包。')).toBe(true);
    expect(HOST_VOICE.test('帮你把想法画成界面')).toBe(false);
  });
});
