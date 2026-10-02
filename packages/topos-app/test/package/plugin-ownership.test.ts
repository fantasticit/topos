import path from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const packageRoot = path.resolve(source, '..');
const gallery = path.join(packageRoot, 'gallery');
const boundaryFiles = [
  path.join(packageRoot, 'package.json'),
  path.join(packageRoot, 'tsconfig.json'),
  path.join(packageRoot, 'tsconfig.build.json'),
  path.join(packageRoot, 'vite.config.ts'),
  path.join(packageRoot, 'vitest.config.ts'),
  path.join(packageRoot, 'vitest.alias.ts'),
];

function filesUnder(root: string): readonly string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

it('模型中心不携带具体插件的用途、参数或展示文案', () => {
  const root = path.join(source, 'features', 'models');
  const files = filesUnder(root);
  const leaks = files.flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return text.match(/defaultSize/g) ?? [];
  });

  expect(leaks).toEqual([]);
});

it('应用包不依赖或导入任何具体轨迹插件实现', () => {
  const files = [...filesUnder(source), ...filesUnder(gallery), ...boundaryFiles];
  const offenders = files.filter((file) =>
    readFileSync(file, 'utf8').includes('plugin-trajectory'),
  );

  expect(offenders.map((file) => path.relative(packageRoot, file))).toEqual([]);
});
