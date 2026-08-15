import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const protocolDir = path.join(packageRoot, 'src', 'protocol');

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return listSourceFiles(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

const files = listSourceFiles(protocolDir);
const sources = files.map(
  (file) => [path.relative(packageRoot, file), readFileSync(file, 'utf8')] as const,
);

/** 剥掉注释，避免"注释里提到 node:fs"被误判成依赖。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('protocol 零运行时依赖', () => {
  it('协议子模块存在且被完整扫描', () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
  });

  it.each(sources)('%s 不引入任何 node: 内置模块', (_file, source) => {
    const code = stripComments(source);

    expect(/from\s+['"]node:/.test(code)).toBe(false);
    expect(/import\s*\(\s*['"]node:/.test(code)).toBe(false);
    expect(/require\s*\(/.test(code)).toBe(false);
  });

  it.each(sources)('%s 不引入裸名 Node 内置模块', (_file, source) => {
    const code = stripComments(source);
    const bareBuiltins =
      /from\s+['"](fs|path|url|os|crypto|buffer|child_process|stream|util)(\/[^'"]*)?['"]/;

    expect(bareBuiltins.test(code)).toBe(false);
  });

  it.each(sources)('%s 不使用 Buffer / process 等 Node 全局', (_file, source) => {
    const code = stripComments(source);

    expect(/\bBuffer\b/.test(code)).toBe(false);
    expect(/\bprocess\s*\./.test(code)).toBe(false);
  });

  it.each(sources)('%s 只从协议子模块内部做相对导入', (_file, source) => {
    const code = stripComments(source);
    const specifiers = [...code.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');

    expect(specifiers.filter((spec) => !spec.startsWith('.'))).toEqual([]);
  });
});
