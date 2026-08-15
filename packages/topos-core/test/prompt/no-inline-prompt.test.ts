import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import * as promptEntry from '@/prompt';

/**
 * spec「提示词来自独立文件」的机检版：源码只负责发现、装配与插值，正文一律在 md 里。
 *
 * 判据取"多行文本字面量"：错误信息、分隔符这类短串不受影响，而任何一段真正的提示词
 * 正文都必然跨行。散文写在 TS 里就再也不能热重载、不能被非工程师改、也无法按节归因。
 */
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const promptSrc = path.join(packageRoot, 'src', 'prompt');

const ANY_LITERAL = /(['"`])(?:\\.|(?!\1)[^\\])*\1/gs;

/**
 * 散文判据：跨两行以上的字面量，或"带换行且很长"的字面量。
 * `'\n\n'` 这种分隔符常量（4 个字符）落不进来，一段真正的提示词正文跑不掉。
 */
function isProseLiteral(literal: string): boolean {
  const realNewlines = (literal.match(/\n/g) ?? []).length;
  const escapedNewlines = (literal.match(/\\n/g) ?? []).length;
  if (realNewlines >= 2) {
    return true;
  }
  return realNewlines + escapedNewlines >= 1 && literal.length > 100;
}

async function listSources(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return listSources(full);
      }
      return entry.name.endsWith('.ts') ? [full] : [];
    }),
  );
  return nested.flat();
}

/** 去掉注释，避免中文说明里的例子被当成内联提示词。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('提示词正文不在源码里', () => {
  it('src/prompt/ 下没有任何多行文本字面量——正文只能在 md 文件中', async () => {
    const files = await listSources(promptSrc);
    const offenders: string[] = [];

    for (const file of files) {
      const source = stripComments(await readFile(file, 'utf8'));
      const literals = source.match(ANY_LITERAL) ?? [];
      if (literals.some(isProseLiteral)) {
        offenders.push(path.relative(packageRoot, file));
      }
    }

    expect(offenders).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
  });

  it('公开面提供的是发现 / 装配 / 记录的能力，没有任何现成正文常量', () => {
    const exported = Object.entries<unknown>(promptEntry).filter(
      ([, value]) => typeof value === 'string' && value.includes('\n'),
    );

    expect(exported).toEqual([]);
  });
});
