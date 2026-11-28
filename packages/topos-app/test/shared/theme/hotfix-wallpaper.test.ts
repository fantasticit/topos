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

it('主内容外壳使用页面角色，不得重复绘制卡片阅读底', () => {
  const declarations = parseCss(
    readFileSync('src/shared/ui/layout.module.css', 'utf8'),
  ).declarations;
  const mainBackgrounds = declarations.filter(
    (one) =>
      one.selector === ":global(html[data-bg-image='on']) .main" && one.property === 'background',
  );
  expect(mainBackgrounds.map((one) => one.value)).toEqual(['var(--surface-page)']);
});
