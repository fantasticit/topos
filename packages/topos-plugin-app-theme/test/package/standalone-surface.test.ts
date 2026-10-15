import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  readonly scripts: { readonly build: string };
  readonly toposPlugin: {
    readonly declares: {
      readonly surfaces: readonly [
        { readonly id: string; readonly entry: string; readonly execution: string },
      ];
    };
  };
};

describe('应用主题设置界面', () => {
  it('manifest 指向插件自己构建并注册的嵌入模块', () => {
    expect(manifest.toposPlugin.declares.surfaces).toEqual([
      expect.objectContaining({
        id: 'appearance-settings',
        entry: 'dist/surface-app/embedded.js',
        execution: 'embedded',
      }),
    ]);
    expect(manifest.scripts.build).toContain('--mode embedded');
  });

  it('嵌入入口复用 owner 的挂载函数，不向 App 泄漏组件', () => {
    const source = readFileSync(path.join(packageRoot, 'src/surface/embedded.ts'), 'utf8');
    expect(source).toContain('mountAppearanceSurface as mountPluginSurface');
    expect(source).not.toMatch(/@topos\/(?:app|host)/);
  });

  it('standalone 与 embedded 共用可清理挂载，并用唯一根节点避免覆盖宿主', () => {
    const source = readFileSync(path.join(packageRoot, 'src/surface/standalone.tsx'), 'utf8');
    expect(source).toContain('providedClient?: PluginSurfaceClient');
    expect(source).toContain('root.unmount()');
    expect(source).toContain('client.close()');
    expect(source).toContain('[data-plugin-standalone="appearance-settings"]');
    expect(source).not.toContain("querySelector<HTMLElement>('#root')");
  });
});
