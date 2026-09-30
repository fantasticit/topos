import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  readonly scripts: { readonly build: string };
  readonly toposPlugin: {
    readonly declares: { readonly surfaces: readonly [{ readonly entry: string }] };
  };
};

describe('定时任务独立界面', () => {
  it('manifest 指向由插件自己构建的 HTML 文档', () => {
    expect(manifest.toposPlugin.declares.surfaces[0].entry).toBe('dist/surface-app/index.html');
    expect(manifest.scripts.build).toContain('vite build');
  });

  it('浏览器入口只经通用 UI API 与宿主通信', () => {
    const source = readFileSync(path.join(packageRoot, 'src/surface/standalone.tsx'), 'utf8');
    expect(source).toContain("from '@topos/plugin-ui-api'");
    expect(source).not.toMatch(/@topos\/(?:app|host|core)/);
  });
});
