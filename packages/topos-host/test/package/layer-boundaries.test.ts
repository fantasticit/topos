/**
 * 层边界扫描：覆盖动态 import() 与字符串拼模块名。
 *
 * ESLint 的 no-restricted-imports 管静态 import；改掉 lint 配置不会让测试变红，
 * 除非有这一条。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');

function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return filesUnder(full);
    }
    return /\.tsx?$/.test(entry) ? [full] : [];
  });
}

function mentions(text: string, moduleName: string): boolean {
  const quoted = `['"\`]${moduleName.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&')}(/[^'"\`]*)?['"\`]`;
  return new RegExp(quoted).test(text);
}

const FORBIDDEN = ['nslide', 'pptx', 'powerpoint', '幻灯片', '演示文稿'];
const FORMAT_ADAPTERS = new Set(['src/office-preview.ts']);

describe('层边界', () => {
  it('src/ 下不引用 @topos/cli（含动态 import）', () => {
    const offenders = filesUnder(srcRoot)
      .map((file) => ({ path: path.relative(packageRoot, file), text: readFileSync(file, 'utf8') }))
      .filter((file) => mentions(file.text, '@topos/cli'))
      .map((file) => file.path);

    expect(offenders).toEqual([]);
  });

  it('src/ 下不出现任何宿主业务词汇', () => {
    const offenders = filesUnder(srcRoot)
      .map((file) => ({ path: path.relative(packageRoot, file), text: readFileSync(file, 'utf8') }))
      .flatMap((file) => {
        const hits = FORBIDDEN.filter((word) =>
          FORMAT_ADAPTERS.has(file.path) && (word === 'pptx' || word === 'powerpoint')
            ? false
            : file.text.toLowerCase().includes(word.toLowerCase()),
        );
        return hits.length === 0 ? [] : [`${file.path}: ${hits.join(', ')}`];
      });

    expect(offenders).toEqual([]);
  });
});

describe('legacy authority 尚未接入发行信任锚', () => {
  it('Host 组合根不创建占位 ownership registry', () => {
    const source = readFileSync(path.join(srcRoot, 'main.ts'), 'utf8');

    expect(source).not.toMatch(/createLegacyOwnershipRegistry|legacyOwnershipTrustKey/u);
  });
});
