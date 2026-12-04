/**
 * 快照文本的整形：改写编号、挑出带值的输入框、打码、截断。全是纯函数。
 *
 * 快照每行形如 `- textbox "Password" [ref=e7]: s3cret`。双引号里的是页面自己的文字，
 * 页面可以在里面写出一段长得像编号的内容，所以只认引号外的 `[ref=…]`。
 */
import { encodeRef } from './refs.js';

const REF_OPEN = '[ref=';
/** 值会直接出现在快照行尾的输入类角色。 */
const VALUE_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton']);
export const MASKED_VALUE = '********';

interface LineRef {
  /** `[ref=` 之后、`]` 之前的内容及其位置。 */
  readonly value: string;
  readonly start: number;
  readonly end: number;
  /** 行尾内联值的起点；没有内联值则没有。 */
  readonly inlineAt: number | undefined;
}

/** 找出一行里引号外的第一个编号，以及它后面的内联值从哪里开始。 */
function scanLine(line: string): LineRef | undefined {
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '\\') {
        i += 1;
      } else if (char === '"') {
        quoted = false;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (line.startsWith(REF_OPEN, i)) {
      const end = line.indexOf(']', i);
      if (end < 0) {
        return undefined;
      }
      const start = i + REF_OPEN.length;
      return { value: line.slice(start, end), start, end, inlineAt: inlineValueAt(line, end) };
    }
  }
  return undefined;
}

/** 编号之后只剩方括号属性，再跟 `: 值`，才算内联值。 */
function inlineValueAt(line: string, refEnd: number): number | undefined {
  const match = /^(?: \[[^\]]*\])*: (?=\S)/u.exec(line.slice(refEnd + 1));
  return match === null ? undefined : refEnd + 1 + match[0].length;
}

export function roleOf(line: string): string {
  return /^\s*- ([a-z]+)/u.exec(line)?.[1] ?? '';
}

/** 一行里引号外的那个原始编号；没有则没有。 */
export function lineRefOf(line: string): string | undefined {
  const found = scanLine(line);
  return found === undefined || found.value === '' ? undefined : found.value;
}

/** 把原始编号改写成带快照序号的对外编号，并收集出现过的原始编号。 */
export function rewriteRefs(text: string, seq: number): { text: string; refs: Set<string> } {
  const refs = new Set<string>();
  const lines = text.split('\n').map((line) => {
    const found = scanLine(line);
    if (found === undefined || found.value === '') {
      return line;
    }
    refs.add(found.value);
    return `${line.slice(0, found.start)}${encodeRef(seq, found.value)}${line.slice(found.end)}`;
  });
  return { text: lines.join('\n'), refs };
}

/** 带内联值的输入类节点的编号（按文本里出现的写法原样返回）。 */
export function valuedFieldRefs(text: string): string[] {
  const refs: string[] = [];
  for (const line of text.split('\n')) {
    const found = scanLine(line);
    if (found?.inlineAt !== undefined && VALUE_ROLES.has(roleOf(line))) {
      refs.push(found.value);
    }
  }
  return refs;
}

/** 把指定编号所在行的内联值换成掩码，其余逐字不动。 */
export function maskFieldValues(text: string, refs: ReadonlySet<string>): string {
  if (refs.size === 0) {
    return text;
  }
  return text
    .split('\n')
    .map((line) => {
      const found = scanLine(line);
      if (found?.inlineAt === undefined || !refs.has(found.value)) {
        return line;
      }
      return `${line.slice(0, found.inlineAt)}${MASKED_VALUE}`;
    })
    .join('\n');
}

/** 超长时按整行截断；连第一行都放不下才硬截。结果不超过 `maxChars`。 */
export function truncateText(
  text: string,
  maxChars: number,
): { text: string; truncated: boolean; totalChars: number } {
  const totalChars = text.length;
  if (totalChars <= maxChars) {
    return { text, truncated: false, totalChars };
  }
  // 截点之后紧跟换行说明这一行本来就完整，不必再往回找。
  const lineEnd = text[maxChars] === '\n' ? maxChars : text.lastIndexOf('\n', maxChars - 1);
  return {
    text: text.slice(0, lineEnd > 0 ? lineEnd : maxChars),
    truncated: true,
    totalChars,
  };
}
