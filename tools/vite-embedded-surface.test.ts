import path from 'node:path';
import { describe, expect, test } from 'vitest';

import { embeddedSurfaceBuild } from './vite-embedded-surface.mjs';

describe('嵌入式插件界面构建', () => {
  test('把依赖里的 Node 环境判断编译成浏览器常量', () => {
    const packageRoot = path.resolve(process.cwd(), '../packages/topos-plugin-mcp');
    const config = embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.ts');

    expect(config.define).toEqual({ 'process.env.NODE_ENV': JSON.stringify('production') });
  });
});
