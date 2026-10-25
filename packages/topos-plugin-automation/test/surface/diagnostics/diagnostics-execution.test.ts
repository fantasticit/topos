import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('诊断界面与设置弹窗共享文档层级', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
  ) as {
    toposPlugin: { declares: { surfaces: { id: string; execution?: string; entry: string }[] } };
  };
  const surface = manifest.toposPlugin.declares.surfaces.find(
    (item) => item.id === 'automation-diagnostics',
  );
  expect(surface?.execution).toBe('embedded');
  expect(surface?.entry).toBe('dist/surface-app/diagnostics-embedded.js');
});
