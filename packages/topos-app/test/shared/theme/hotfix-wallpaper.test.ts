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

it('命令面板查询聚焦与其余分隔线消费相同角色', () => {
  const declarations = parseCss(
    readFileSync('src/features/command-palette/ui/command-palette.module.css', 'utf8'),
  ).declarations;
  const focus = declarations.find(
    (one) => one.selector === '.query:focus-within' && one.property === 'border-bottom-color',
  );
  const separators = declarations.filter(
    (one) =>
      ['.query', '.scopes', '.footer'].includes(one.selector) && one.property.startsWith('border-'),
  );
  expect(separators.length).toBeGreaterThanOrEqual(3);
  for (const separator of separators) {
    expect(separator.value.endsWith(focus!.value)).toBe(true);
  }
});
