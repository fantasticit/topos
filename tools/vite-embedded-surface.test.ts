import path from 'node:path';
import { describe, expect, test } from 'vitest';

import { embeddedSurfaceBuild } from './vite-embedded-surface.mjs';

describe('嵌入式插件界面构建', () => {
  test('把依赖里的 Node 环境判断编译成浏览器常量', () => {
    const packageRoot = path.resolve(process.cwd(), '../packages/topos-plugin-mcp');
    const config = embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.ts');

    expect(config.define).toEqual({ 'process.env.NODE_ENV': JSON.stringify('production') });
  });

  test('界面样式收进界面根，*.overlay.css 原样放行给 portal 弹窗', () => {
    const packageRoot = path.resolve(process.cwd(), '../packages/topos-plugin-mcp');
    const boundary = embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.ts').plugins.find(
      (one: { name: string }) => one.name === 'topos-embedded-surface-css-boundary',
    );
    const transform = boundary?.transform as (source: string, id: string) => unknown;
    const rule = '.skill-footer { gap: 8px; }';

    const scoped = transform(rule, '/pkg/src/surface/standalone.css') as { code: string };
    expect(scoped.code).toContain('[data-plugin-surface-root] .skill-footer');
    expect(transform(rule, '/pkg/src/surface/dialogs.overlay.css')).toBeUndefined();
  });

  test('带主题条件的文档壳不改写成插件根，混合选择器保留组件规则', () => {
    const packageRoot = path.resolve(process.cwd(), '../packages/topos-plugin-mcp');
    const boundary = embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.ts').plugins.find(
      (one: { name: string }) => one.name === 'topos-embedded-surface-css-boundary',
    );
    const transform = boundary?.transform as (source: string, id: string) => { code: string };
    const source = `
      :root[data-scheme='dark'] { --fixture-shell-mode: explicit; }
      @media (prefers-color-scheme: dark) {
        :root:not([data-scheme]) { --fixture-shell-mode: fallback; }
      }
      :root[data-bg-image='on'], .toolbar { --fixture-component: toolbar; }
      #root[data-surface-state='failed'] { --fixture-component: recovery; }
    `;
    const { code } = transform(source, '/pkg/src/surface/standalone.css');

    expect(code).not.toContain('--fixture-shell-mode');
    expect(code).not.toContain('data-bg-image');
    expect(code).toContain('[data-plugin-surface-root] .toolbar');
    expect(code).toContain("[data-plugin-surface-root][data-surface-state='failed']");
  });

  test('rc-util 的样式注入入口被换成按包独立的容器，且不递归解析自身', async () => {
    const packageRoot = path.resolve(process.cwd(), '../packages/topos-plugin-mcp');
    const config = embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.ts');
    const plugin = config.plugins.find(
      (one: { name: string }) => one.name === 'topos-embedded-surface-style-container',
    );
    const real = '/x/@rc-component/util/es/Dom/dynamicCSS.js';
    const context = { resolve: async () => ({ id: real }) };

    const virtual = await plugin.resolveId.call(
      context,
      '@rc-component/util/es/Dom/dynamicCSS',
      '/x/cssinjs.js',
      {},
    );
    expect(virtual).toContain(real);
    expect(await plugin.resolveId.call(context, real, virtual, {})).toBeUndefined();
    expect(await plugin.resolveId.call(context, 'react', '/x/a.js', {})).toBeUndefined();

    const code = plugin.load(virtual);
    // 缺省落点必须兜底到本包自己的容器；只写 attachTo 字样杀不死「去掉兜底」这一变异。
    expect(code).toContain('attachTo: option?.attachTo ?? styleHost()');
    expect(code).toContain('data-plugin-surface-styles');
    expect(code).toContain(JSON.stringify(real));
  });
});
