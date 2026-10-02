import path from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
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
