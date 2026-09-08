import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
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
