import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  readonly scripts: { readonly build: string };
  readonly toposPlugin: {
    readonly declares: {
      readonly surfaces: readonly {
        readonly id: string;
        readonly entry: string;
        readonly slot: string;
        readonly conversationVisibility?: string;
      }[];
    };
  };
};

describe('消息通道独立界面', () => {
  it('manifest 的两张表面都指向插件自己构建的 HTML 文档', () => {
    expect(manifest.toposPlugin.declares.surfaces).toEqual([
      expect.objectContaining({
        id: 'assistants',
        slot: 'route',
        entry: 'dist/surface-app/index.html',
      }),
      expect.objectContaining({
        id: 'assistant-channel-settings',
        slot: 'conversation-overlay',
        entry: 'dist/surface-app/settings.html',
        conversationVisibility: 'pinned',
      }),
    ]);
    expect(manifest.scripts.build).toContain('vite build');
  });

  it('浏览器入口只经通用 UI API 与宿主通信', () => {
    const sources = ['standalone.tsx', 'overlay-standalone.tsx'].map((file) =>
      readFileSync(path.join(packageRoot, 'src/surface', file), 'utf8'),
    );
    expect(sources.join('\n')).toContain("from '@topos/plugin-ui-api'");
    expect(sources.join('\n')).toContain("client.call('conversation.open'");
    expect(sources.join('\n')).not.toMatch(/@topos\/(?:app|host|core)/);
  });
});
