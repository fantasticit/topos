import path from 'node:path';
import { describe, expect, test } from 'vitest';

import { embeddedSurfaceBuild } from './vite-embedded-surface.mjs';

describe('嵌入式插件界面构建', () => {
  test('把依赖里的 Node 环境判断编译成浏览器常量', () => {
    const packageRoot = path.resolve(process.cwd(), '../packages/topos-plugin-mcp');
    const config = embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.ts');

    expect(config.define).toEqual({ 'process.env.NODE_ENV': JSON.stringify('production') });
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
