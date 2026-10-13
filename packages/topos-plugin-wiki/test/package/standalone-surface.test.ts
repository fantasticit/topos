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

describe('知识库独立界面', () => {
  it('manifest 声明由插件自己构建的嵌入式知识库页面', () => {
    expect(manifest.toposPlugin.declares.surfaces).toEqual([
      expect.objectContaining({
        id: 'wiki',
        entry: 'dist/surface-app/embedded.js',
        execution: 'embedded',
      }),
    ]);
    expect(manifest.scripts.build).toContain('--mode embedded');
  });

  it('浏览器入口只经通用 UI API 与宿主通信', () => {
    const source = readFileSync(path.join(packageRoot, 'src/surface/standalone.tsx'), 'utf8');
    expect(source).toContain("from '@topos/plugin-ui-api'");
    expect(source).not.toMatch(/@topos\/(?:app|host|core)/);
  });
});
