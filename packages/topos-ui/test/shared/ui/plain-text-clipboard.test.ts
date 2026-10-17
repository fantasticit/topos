/**
 * **粘进来的纯文本怎么拆段。**
 *
 * 这一份是三个编辑器共用的规则，所以判据钉在它自己这一层：组件那边的用例证明「接上了」，
 * 这边的用例证明「拆得对」。样本挑的全是 ProseMirror 缺省那份会丢东西的形态——
 * 它用 `/(?:\r\n?|\n)+/`，`+` 量词把连续换行折成一次分割。
 */
import { Schema, type Slice } from '@tiptap/pm/model';
import { expect, it } from 'vitest';

import { plainTextClipboardParser } from '@/shared/ui/plain-text-clipboard.js';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    text: { group: 'inline' },
  },
});

/** 拆出来的那几段再按单个换行接回去——与编辑器取文本时做的是同一件事。 */
function roundTrip(text: string): string {
  const doc = schema.node('doc', null, [schema.node('paragraph')]);
  const slice: Slice = plainTextClipboardParser(text, doc.resolve(1));
  const lines: string[] = [];
  slice.content.forEach((node) => lines.push(node.textContent));
  return lines.join('\n');
}

it('单行与多行原样往返', () => {
  expect(roundTrip('一行')).toBe('一行');
  expect(roundTrip('第一行\n第二行')).toBe('第一行\n第二行');
});

it('段落之间的空行留着，连着几个就是几个', () => {
  expect(roundTrip('第一段\n\n第二段')).toBe('第一段\n\n第二段');
  expect(roundTrip('A\n\n\nB')).toBe('A\n\n\nB');
  expect(roundTrip('A\n\n\n\n\nB')).toBe('A\n\n\n\n\nB');
});

it('开头、结尾、整段都是空行的也不被裁掉', () => {
  expect(roundTrip('\n\n开头有空行')).toBe('\n\n开头有空行');
  expect(roundTrip('结尾有空行\n\n')).toBe('结尾有空行\n\n');
  expect(roundTrip('\n\n\n')).toBe('\n\n\n');
});

/** 只有空格或制表符的行不是空行：缩进是正文的一部分（扩展能力源码面靠这条吃饭）。 */
it('只有空白的行原样留着', () => {
  expect(roundTrip('a\n   \n\t\nb')).toBe('a\n   \n\t\nb');
  expect(roundTrip('行尾有空格   \nb')).toBe('行尾有空格   \nb');
});

/** 与 ProseMirror 自身一致：`\r\n` 与单个 `\r` 都归一成 `\n`。 */
it('CRLF 归一成 LF', () => {
  expect(roundTrip('a\r\n\r\nb\rc')).toBe('a\n\nb\nc');
});

it('一份 SKILL.md 的头与正文逐字不动', () => {
  const source = '---\nname: x\n---\n\n# 标题\n\n正文第一段\n\n正文第二段';
  expect(roundTrip(source)).toBe(source);
});

it('引用文法与空行混在一起也不受影响', () => {
  const source = '@guide{research}\n\n看一下 @file{a1|a.md}\n\n结束';
  expect(roundTrip(source)).toBe(source);
});
