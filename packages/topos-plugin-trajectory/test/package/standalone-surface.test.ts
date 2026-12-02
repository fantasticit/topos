import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(__dirname, '../..');
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  readonly scripts: { readonly build: string };
  readonly toposPlugin: {
    readonly protocol: string;
    readonly declares: {
      readonly surfaces: readonly [
        {
          readonly id: string;
          readonly slot: string;
          readonly entry: string;
          readonly execution: string;
        },
      ];
    };
  };
};

describe('轨迹独立界面', () => {
  it('manifest 声明通用会话观察槽和插件自有嵌入式产物', () => {
    expect(manifest.toposPlugin.protocol).toBe('1.12');
    expect(manifest.toposPlugin.declares.surfaces).toEqual([
      expect.objectContaining({
        id: 'trajectory',
        slot: 'conversation-overlay',
        entry: 'dist/surface-app/embedded.js',
        execution: 'embedded',
      }),
    ]);
    expect(manifest.scripts.build).toContain('vite build');
    expect(manifest.scripts.build).toContain('--mode embedded');
  });

  it('浏览器入口只经通用 UI API 与平台通信', () => {
    const source = readFileSync(path.join(packageRoot, 'src/surface/standalone.tsx'), 'utf8');
    expect(source).toContain("from '@topos/plugin-ui-api'");
    expect(source).not.toMatch(/@topos\/(?:app|host)/u);
  });
});
