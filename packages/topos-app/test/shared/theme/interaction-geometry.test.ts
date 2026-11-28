import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseCss } from '@/../test/css-cascade.js';

const geometry =
  /^(?:padding(?:-.*)?|margin(?:-.*)?|width|height|font-weight|line-height|border(?:-width|-style)?|transform)$/;

it('工具与建议交互态不添加尺寸声明，基态常驻边框槽', () => {
  const shared = parseCss(
    readFileSync('../topos-ui/src/shared/theme/button-geometry.css', 'utf8'),
  ).declarations;
  const reserved = shared.filter((one) =>
    one.selector.split(',').some((part) => part.trim() === '.ant-btn'),
  );
  expect(reserved.map((one) => one.property)).toContain('border-width');
  expect(reserved.map((one) => one.property)).toContain('border-style');
  for (const file of [
    'src/app/composition/launchpad-v6.module.css',
    'src/features/conversation/ui/composer/composer-workspace.module.css',
    'src/features/conversation/ui/composer/composer-plus.module.css',
    'src/app/shell/nav-item.module.css',
  ]) {
    const declarations = parseCss(readFileSync(file, 'utf8')).declarations;
    const changed = declarations.filter(
      (one) => /:(?:hover|active|focus-visible)/.test(one.selector) && geometry.test(one.property),
    );
    expect(changed, file).toEqual([]);
  }
});

it('侧栏选中与卡片状态保持固定几何，操作图标不挤占行宽', () => {
  for (const file of [
    'src/shared/ui/sidebar.module.css',
    'src/app/composition/sidebar-sections.module.css',
  ]) {
    const declarations = parseCss(readFileSync(file, 'utf8')).declarations;
    expect(
      declarations.filter(
        (one) =>
          /:(?:hover|active|focus-visible|focus-within)|\[data-(?:selected|current)=/.test(
            one.selector,
          ) && geometry.test(one.property),
      ),
      file,
    ).toEqual([]);
  }
  const declarations = parseCss(
    readFileSync('src/app/composition/sidebar-sections.module.css', 'utf8'),
  ).declarations;
  expect(
    declarations
      .filter((one) => one.selector === '.itemRow' && one.property === 'height')
      .map((one) => one.value),
  ).toEqual(['64px']);
  for (const selector of ['.feedback', '.itemMenu:global(.ant-btn)']) {
    expect(
      declarations.some(
        (one) =>
          one.selector === selector && one.property === 'position' && one.value === 'absolute',
      ),
    ).toBe(true);
  }
});
