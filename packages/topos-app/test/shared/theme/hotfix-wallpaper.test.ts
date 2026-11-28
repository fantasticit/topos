import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseCss } from '@/../test/css-cascade.js';
it('设置外壳继承根背景角色，不在本地切断壁纸层叠', () => {
  const css = readFileSync('src/app/composition/app-settings.module.css', 'utf8');
  const local = parseCss(css).declarations.filter(
    (one) =>
      one.media.length === 0 &&
      one.selector.includes('.shell') &&
      one.property.startsWith('--settings-') &&
      one.property.endsWith('-surface'),
  );
  expect(local).toHaveLength(0);
});
