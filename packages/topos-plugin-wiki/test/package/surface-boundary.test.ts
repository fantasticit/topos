import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
const source = fileURLToPath(new URL('../../src/', import.meta.url));
function importsIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return importsIn(file);
    }
    if (!/\.tsx?$/.test(file)) {
      return [];
    }
    return [...readFileSync(file, 'utf8').matchAll(/(?:from\s*|import\s*)['"]([^'"]+)['"]/g)].map(
      (match) => match[1]!,
    );
  });
}
it('插件不反向依赖宿主、命令行或 app', () => {
  expect(importsIn(source).filter((name) => /^@topos\/(app|host|cli)(?:\/|$)/.test(name))).toEqual(
    [],
  );
});
it('页面入口不直接使用 node 或宿主实现', () => {
  expect(
    importsIn(path.join(source, 'surface')).filter(
      (name) =>
        name.startsWith('node:') || name.includes('/topos-app/') || name.includes('/topos-host/'),
    ),
  ).toEqual([]);
});
