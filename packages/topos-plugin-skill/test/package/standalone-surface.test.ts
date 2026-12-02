import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  readonly scripts: { readonly build: string };
  readonly toposPlugin: {
    readonly declares: {
      readonly surfaces: readonly [
        {
          readonly id: string;
          readonly entry: string;
          readonly execution: string;
          readonly navPlacement?: string;
          readonly collectionPlacement?: string;
          readonly order?: number;
        },
      ];
    };
  };
};

/** 界面源码已按组件拆分，约束作用于整个 `src/surface` 的 tsx。 */
function surfaceSource(): string {
  const dir = path.join(packageRoot, 'src/surface');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.tsx'))
    .map((name) => readFileSync(path.join(dir, name), 'utf8'))
    .join('\n');
}

describe('技能独立界面', () => {
  it('manifest 自己声明目录页面与管理技能动作', () => {
    expect(manifest.toposPlugin.declares.surfaces).toEqual([
      expect.objectContaining({
        id: 'skills',
        entry: 'dist/surface-app/embedded.js',
        execution: 'embedded',
        collectionPlacement: 'resources',
      }),
    ]);
    expect(manifest.toposPlugin.declares.surfaces[0].navPlacement).toBeUndefined();
    expect(manifest.scripts.build).toContain('--mode embedded');
  });

  it('浏览器入口只经通用 UI API 与宿主通信', () => {
    const source = surfaceSource();
    expect(source).toContain("from '@topos/plugin-ui-api'");
    expect(source).not.toMatch(/@topos\/(?:app|host|core)/);
  });

  it('技能阅读器不打包转录专用的代码高亮与图表渲染器', () => {
    const source = surfaceSource();
    expect(source).not.toContain('shared/ui/MarkdownBody.js');
    expect(source).toContain("from './skill-markdown-body.js'");
  });
});
