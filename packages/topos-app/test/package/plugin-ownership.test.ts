import path from 'node:path';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
it('插件专用页面不再驻留于 app 特性树', () => {
  const dirs = ['wiki', 'automation'].filter((name) =>
    existsSync(path.join(source, 'features', name)),
  );
  expect(dirs).toEqual([]);
});
it('宿主页面组合没有专用插件 RPC 与状态字段', () => {
  const files = ['AppWorkspace.tsx', 'WorkspaceRoutes.tsx', 'live-state.ts'];
  const leaks = files.flatMap(
    (name) =>
      readFileSync(path.join(source, 'app/composition', name), 'utf8').match(
        /(?:wiki|automation)\.(?:snapshot|list|save|delete)|live\.automation/g,
      ) ?? [],
  );
  expect(leaks).toEqual([]);
});

it('模型中心不携带具体插件的用途、参数或展示文案', () => {
  const root = path.join(source, 'features', 'models');
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
  const leaks = files.flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return text.match(/image-generation|defaultSize|图像生成/g) ?? [];
  });

  expect(leaks).toEqual([]);
});
