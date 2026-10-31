import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');

it('公开转录入口的包内依赖不要求消费者沿用 app 的路径别名', () => {
  const options: ts.CompilerOptions = {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    baseUrl: packageRoot,
    paths: { '@/*': ['consumer/*'] },
  };
  const pending = [path.join(srcRoot, 'features/conversation/model/transcript/index.ts')];
  const visited = new Set<string>();
  const unresolved: string[] = [];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (visited.has(file)) {
      continue;
    }
    visited.add(file);
    const imports = ts.preProcessFile(readFileSync(file, 'utf8')).importedFiles;
    for (const entry of imports) {
      if (!entry.fileName.startsWith('.') && !entry.fileName.startsWith('@/')) {
        continue;
      }
      const resolved = ts.resolveModuleName(entry.fileName, file, options, ts.sys).resolvedModule;
      if (resolved === undefined) {
        unresolved.push(`${path.relative(srcRoot, file)}: ${entry.fileName}`);
      } else if (resolved.resolvedFileName.startsWith(srcRoot.replaceAll('\\', '/'))) {
        pending.push(resolved.resolvedFileName);
      }
    }
  }
  expect(unresolved).toEqual([]);
});
