import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

const sourceRoot = path.resolve(import.meta.dirname, '../../src');

function sourceFiles(root: string): readonly string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/u.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

it('App 的 library 控制调用只经动态插件 owner，不保留专用 Host RPC', () => {
  const files = sourceFiles(sourceRoot);
  const directCalls = files.flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return [...source.matchAll(/\.call\(\s*['"](library\.[^'"]+)['"]/gu)].map(
      (match) => `${path.relative(sourceRoot, file)}: ${String(match[1])}`,
    );
  });
  const staticOwnerBindings = files.flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return /pluginId\s*:\s*['"]@topos\/plugin-artifact['"]/u.test(source)
      ? [path.relative(sourceRoot, file)]
      : [];
  });

  expect(directCalls).toEqual([]);
  expect(staticOwnerBindings).toEqual([]);
});
