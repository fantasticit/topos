/** 侧栏属于标题栏下方的导航层，分隔线不得穿过整窗标题栏。 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseCss, type CssDeclaration } from '../../css-cascade.js';

const SHEET = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../src/shared/ui/layout.module.css',
  ),
  'utf8',
);
const PARSED = parseCss(SHEET.replace(/:global\(([^)]*)\)/gu, '$1'));

function onSider(predicate: (one: CssDeclaration) => boolean): readonly CssDeclaration[] {
  return PARSED.declarations.filter(
    (one) => one.selector.includes('.ant-layout-sider') && predicate(one),
  );
}

describe('侧栏与读区之间的分隔线', () => {
  it('侧栏不用整高 border 画线', () => {
    const borders = onSider(
      (one) => one.property === 'border-right' || one.property === 'border-right-width',
    );

    expect(borders).toHaveLength(0);
  });

  it('普通平台从侧栏顶端画线，Windows 把唯一边界交给主体', () => {
    const after = onSider((one) => one.selector.endsWith('::after'));
    const base = after.filter((one) => one.selector === '.root .ant-layout-sider::after');
    const tops = base.filter((one) => one.property === 'top');
    const windowsContent = after.find(
      (one) =>
        one.selector.includes("html[data-platform='windows'][data-titlebar='overlay']") &&
        one.property === 'content',
    );

    expect(tops).toHaveLength(1);
    expect(tops[0]?.value.trim()).toBe('0');
    expect(windowsContent?.value.trim()).toBe('none');
  });
});
