/**
 * **机检：活动面板里不许出现口语。**
 *
 * `control/rules/user-facing-copy.md` 自陈「没有机检——这是措辞，规则引擎判不了」，并明令
 * **不许用断言文案来守它**（那种用例会把一次正常的措辞改进变成一片红）。这份用例走的是
 * 另一条路，与 `active-dock-wording.test.ts` 同一种形态：**扫源码里有没有那张禁用词表上
 * 的词**，而不是断言某一句话写成什么样。改措辞不会让它红；把口语写回去才会。
 *
 * **它是一道棘轮，不是普适的措辞检查**——表上只收 `control/rules/user-facing-copy.md`
 * 逐字点名的那些，以及本轮实测改掉的那几处。判不了「这句话说没说清下一步」，那一半仍然
 * 靠人读。
 *
 * 变异检验实测：把依赖那句话改回「还欠着 N 件事」（用户原话点名的那种说法），此前十一份
 * 面板用例**一条都不红**；有了这份之后当场红。
 *
 * **扫之前先去掉注释**：这份文件与被扫的那份里都写着反例（本段就是），不去掉就全是误报。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

/**
 * 禁用词。前一组逐字来自 `control/rules/user-facing-copy.md` 的术语表与「三条禁令」，
 * 后一组是本轮改掉的那几处的原样（防它们长回来）。
 */
const FORBIDDEN = [
  // 术语表 / 禁令二：口语、调侃
  '派活',
  '干活',
  '跑活',
  '搞定',
  '挂了',
  '崩了',
  '拨一下',
  '拨开关',
  '欠着',
  '哎呀',
  '好啦',
  '本机没有',
  '这台机器上',
  '收场',
  // 裁决一：第二人称一律用「您」
  '你',
  // 本轮改掉的原文（「暂时」是句安慰话，「任务」不是这个产品里条目的正式名称）
  '暂时无法',
  '项任务完成',
  '当前在等',
  '项活跃',
];

/** 去掉块注释与行注释。字符串里的 `//` 在这份代码里不出现，无需更精细的词法分析。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
}

describe('活动面板的措辞不许退回口语', () => {
  it.each([
    'features/conversation/ui/activity/ActiveDock.tsx',
    'features/conversation/model/activity/active-dock.ts',
  ])('%s 里不出现禁用词表上的任何一个', (file) => {
    const source = stripComments(readFileSync(path.join(srcDir, file), 'utf8'));
    const hits = FORBIDDEN.filter((word) => source.includes(word));
    expect(hits).toEqual([]);
  });
});
