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
    const boundary = embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.ts').plugins[0];
    const transform = boundary?.transform as (source: string, id: string) => unknown;
    const rule = '.skill-footer { gap: 8px; }';

    const scoped = transform(rule, '/pkg/src/surface/standalone.css') as { code: string };
    expect(scoped.code).toContain('[data-plugin-surface-root] .skill-footer');
    expect(transform(rule, '/pkg/src/surface/dialogs.overlay.css')).toBeUndefined();
  });
});
