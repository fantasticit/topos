/**
 * 层边界扫描：覆盖动态 import() 与字符串拼模块名。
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

describe('层边界', () => {
  it('src/ 不引用 @topos/cli、@topos/host、node:fs（含动态 import）', () => {
    const offenders = filesUnder(srcRoot)
      .map((file) => ({ path: path.relative(packageRoot, file), text: readFileSync(file, 'utf8') }))
      .flatMap((file) => {
        const hits = ['@topos/cli', '@topos/host', 'node:fs', '@tauri-apps/plugin-fs'].filter(
          (name) => mentions(file.text, name),
        );
        const view =
          file.text.includes("from '@topos/cli") || file.text.includes('topos-cli/src/view');
        return hits.length === 0 && !view
          ? []
          : [`${file.path}: ${[...hits, view ? 'cli-view' : ''].join(', ')}`];
      });
    expect(offenders).toEqual([]);
  });
});
