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
        readonly execution?: string;
        readonly slot: string;
        readonly conversationVisibility?: string;
      }[];
    };
  };
};

describe('消息通道插件界面', () => {
  it('manifest 的两张表面都指向插件自己注册的嵌入模块', () => {
    expect(manifest.toposPlugin.declares.surfaces).toEqual([
      expect.objectContaining({
        id: 'assistants',
        slot: 'settings',
        entry: 'dist/surface-app/embedded.js',
        execution: 'embedded',
      }),
      expect.objectContaining({
        id: 'assistant-channel-settings',
        slot: 'conversation-overlay',
        entry: 'dist/surface-app/embedded.js',
        execution: 'embedded',
        conversationVisibility: 'pinned',
      }),
    ]);
    expect(manifest.scripts.build).toContain('--mode embedded');
  });

  it('嵌入入口复用 owner 的两张挂载函数，不向 App 泄漏组件', () => {
    const source = readFileSync(path.join(packageRoot, 'src/surface/embedded.ts'), 'utf8');
    expect(source).toContain("export { mountAssistantChannelSurface } from './standalone.js';");
    expect(source).toContain(
      "export { mountAssistantChannelOverlay } from './overlay-standalone.js';",
    );
    expect(source).not.toMatch(/@topos\/(?:app|host)/);
  });

  it('独立入口与 embedded 共用可清理挂载，并避免覆盖宿主根节点', () => {
    const sources = ['standalone.tsx', 'overlay-standalone.tsx'].map((file) =>
      readFileSync(path.join(packageRoot, 'src/surface', file), 'utf8'),
    );
    expect(sources.join('\n')).toContain("from '@topos/plugin-ui-api'");
    expect(sources.join('\n')).toContain("client.call('conversation.open'");
    expect(sources.join('\n')).toContain('providedClient?: PluginSurfaceClient');
    expect(sources.join('\n')).toContain('root.unmount()');
    expect(sources.join('\n')).toContain('client.close()');
    expect(sources.join('\n')).not.toContain("querySelector<HTMLElement>('#root')");
    expect(sources.join('\n')).not.toMatch(/@topos\/(?:app|host|core)/);
  });

  it('连接管理浮层进入应用级浮层账本', () => {
    // R3 后详情文件承载真正浮层；AppModal 与 AppOverlay 同走应用账本，行为由公共原语用例证明。
    // 每个承载文件单独核对公开包装的导入与调用，避免一处合法导入掩盖另一处裸浮层。
    for (const file of ['ConnectorDetail.tsx']) {
      const source = readFileSync(path.join(packageRoot, 'src/surface/ui', file), 'utf8');
      expect(source).toMatch(
        /import\s*\{[^}]*\bApp(?:Modal|Overlay)\b[^}]*\}\s*from '@topos\/ui\/shared\/ui\/AppOverlay\.js'/,
      );
      expect(source).toMatch(/<App(?:Modal|Overlay)\b/);
      expect(source).not.toMatch(/import\s*\{[^}]*\b(?:Modal|Drawer)\b[^}]*\}\s*from 'antd'/);
    }
  });
});
