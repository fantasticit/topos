import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState } from '@/app/composition/app-state.js';
import sidebar from '@/shared/ui/sidebar.module.css';
import nav from '@/app/shell/nav-item.module.css';

const stylesheet = document.createElement('style');
afterEach(() => {
  cleanup();
  stylesheet.remove();
});

function compiledModule(path: string, classes: Readonly<Record<string, string>>) {
  const filename = resolve(path);
  const source = readFileSync(filename, 'utf8');
  const names = [...source.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((match) => match[1]!);
  const mapping = Object.fromEntries(names.map((name) => [name, classes[name]]));
  return execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { preprocessCSS, resolveConfig } from 'vite';
       import { readFile } from 'node:fs/promises';
       const names = JSON.parse(process.argv[2]);
       const config = await resolveConfig({ configFile: false, css: { modules: {
         generateScopedName: (name) => names[name] || 'scoped_' + name,
       } } }, 'serve');
       const result = await preprocessCSS(await readFile(process.argv[1], 'utf8'), process.argv[1], config);
       process.stdout.write(result.code);`,
      filename,
      JSON.stringify(mapping),
    ],
    { encoding: 'utf8' },
  );
}

const GEOMETRY = [
  'display',
  'position',
  'top',
  'left',
  'height',
  'min-height',
  'max-height',
  'width',
  'padding-top',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'border-top-width',
  'border-bottom-width',
  'border-left-width',
  'border-right-width',
  'line-height',
  'transform',
  'align-items',
  'justify-content',
  'font-size',
  'font-weight',
  'box-sizing',
  'gap',
];
function geometryOf(element: Element) {
  const style = getComputedStyle(element);
  return Object.fromEntries(
    GEOMETRY.map((property) => [property, style.getPropertyValue(property)]),
  );
}

it('侧栏用户入口、图标和其他按钮的交互状态不改变盒模型', () => {
  // jsdom 不布局且不能驱动伪类；仅将伪类转为测试属性，保留真实编译后的选择器与声明；另行审计状态规则以弥补 jsdom 的层叠局限。
  stylesheet.textContent = [
    compiledModule('src/shared/ui/sidebar.module.css', sidebar),
    compiledModule('src/app/shell/nav-item.module.css', nav),
  ]
    .join('\n')
    .replace(
      /:(hover|active|focus-visible|focus-within|focus)(?![\w-])/g,
      (_, state: string) => `[data-sidebar-test-${state}]`,
    );
  const geometryChanges = [
    ...stylesheet.textContent.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g),
  ]
    .filter((rule) => rule[1]!.includes('data-sidebar-test-'))
    .flatMap((rule) =>
      [...rule[2]!.matchAll(/([\w-]+)\s*:/g)]
        .map((declaration) => declaration[1]!)
        .filter((property) =>
          /^(?:(?:min-|max-)?(?:width|height)|(?:padding|margin)(?:-[\w-]+)?|border(?:-(?:[\w-]+-)?(?:width|style))?|line-height|transform|position|display|top|left|right|bottom|inset(?:-[\w-]+)?|font(?:-[\w-]+)?|align-items|justify-content|gap|box-sizing)$/.test(
            property,
          ),
        )
        .map((property) => ({ selector: rule[1]!.trim(), property })),
    );
  expect(geometryChanges).toEqual([]);
  document.head.append(stylesheet);
  const { container } = render(
    <AppSidebar
      state={initialState()}
      dispatch={vi.fn()}
      workspaces={[{ id: 'workspace-one', name: '工作区甲' }]}
    />,
  );
  const targets = [
    ...container.querySelectorAll(
      `button, .${sidebar.identityCard} svg, .${sidebar.identityCard} span`,
    ),
  ];
  expect(container.querySelector(`.${sidebar.identityCard}`)).not.toBeNull();
  const baseline = targets.map(geometryOf);
  for (const state of ['hover', 'active', 'focus', 'focus-visible']) {
    const nodes = [...container.querySelectorAll('*')];
    nodes.forEach((node) => node.setAttribute(`data-sidebar-test-${state}`, ''));
    expect(targets.map(geometryOf), state).toEqual(baseline);
    nodes.forEach((node) => node.removeAttribute(`data-sidebar-test-${state}`));
  }
});
