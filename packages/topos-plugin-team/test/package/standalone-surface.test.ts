import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  readonly scripts: { readonly build: string };
  readonly toposPlugin: {
    readonly declares: {
      readonly surfaces: readonly [{ readonly entry: string; readonly execution: string }];
    };
  };
};

describe('智能体独立界面', () => {
  it('manifest 指向由插件自己构建并注册的嵌入模块', () => {
    expect(manifest.toposPlugin.declares.surfaces[0]).toMatchObject({
      entry: 'dist/surface-app/embedded.js',
      execution: 'embedded',
    });
    expect(manifest.scripts.build).toContain('--mode embedded');
  });

  it('浏览器入口只经通用 UI API 与宿主通信', () => {
    const source = readFileSync(path.join(packageRoot, 'src/surface/standalone.tsx'), 'utf8');
    expect(source).toContain("from '@topos/plugin-ui-api'");
    expect(source).not.toMatch(/@topos\/(?:app|host|core)/);
  });

  it('浏览器入口加载组件重置与共享主题骨架', () => {
    const source = readFileSync(path.join(packageRoot, 'src/surface/standalone.tsx'), 'utf8');
    expect(source).toContain("import 'antd/dist/reset.css'");
    expect(source).toContain("import '@topos/ui/shared/theme/tokens.css'");
    expect(source).toContain('await surfaceAppearanceOf(client)');
    expect(source).toContain('paintSurfaceRoot(document.documentElement, appearance)');
    expect(source).toContain('<SurfaceConfigProvider');
    expect(source).toContain('scheme={appearance.scheme}');
    expect(source).toContain('typeSize={appearance.typeSize}');
  });
});
