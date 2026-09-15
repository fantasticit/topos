/**
 * **这套文法认什么、不认什么。**
 *
 * `mentionOfToken` 是粘贴规则的判据：它说 `undefined`，那一段就原样留在正文里，不造芯片。
 * 造出一枚空芯片的后果是屏幕上像模像样、点下去什么都没有，而且发出去的引用指向空标识
 * ——那种错误没有任何一处会报出来，只能在这一层钉住。
 */
import { expect, it } from 'vitest';
import { MENTION_TOKEN, mentionOfToken, parseMentions } from '@/shared/lib/mention.js';

it('标识与名字分开写的那几种，两截各归各位', () => {
  expect(mentionOfToken('file', 'uploads/a.txt|a.txt')).toEqual({
    kind: 'file',
    id: 'uploads/a.txt',
    label: 'a.txt',
  });
  expect(mentionOfToken('skill', 'research')).toEqual({
    kind: 'skill',
    id: 'research',
    label: 'research',
  });
});

it('名字空着就退回标识，不留一枚没有名字的芯片', () => {
  expect(mentionOfToken('file', 'uploads/a.txt|')).toEqual({
    kind: 'file',
    id: 'uploads/a.txt',
    label: 'uploads/a.txt',
  });
});

it('标识空着一律不认', () => {
  expect(mentionOfToken('skill', '')).toBeUndefined();
  expect(mentionOfToken('file', '|a.txt')).toBeUndefined();
  expect(mentionOfToken('skill', undefined)).toBeUndefined();
  expect(mentionOfToken(undefined, 'research')).toBeUndefined();
});

/**
 * 白名单不是摆设：正则的种类分支与 `MENTION_KINDS` 同源，但这个函数是导出的，
 * 别处（粘贴规则之外的调用方）完全可能递一个本文法不认识的种类进来。
 */
it('不在本文法里的种类一律不认', () => {
  expect(mentionOfToken('workspace', 'ws-1')).toBeUndefined();
  expect(mentionOfToken('', 'ws-1')).toBeUndefined();
});

/**
 * 正则是**共享的一份**（粘贴规则与投影都用它）。共享的前提是走 `matchAll`——
 * 它按规范克隆后再扫，不回写 `lastIndex`。这条用例守的就是那个前提：连扫两遍，
 * 第二遍不会因为上一遍的进度而漏掉开头那一枚。
 */
it('连扫两遍结果一样，共享这一份正则不会串扫描进度', () => {
  const text = '@skill{research} 与 @file{a1|notes.md}';
  const first = parseMentions(text).map((span) => span.mention.id);
  const second = parseMentions(text).map((span) => span.mention.id);
  expect(first).toEqual(['research', 'a1']);
  expect(second).toEqual(first);
  expect(MENTION_TOKEN.lastIndex).toBe(0);
});
