import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  name: string;
  files?: readonly string[];
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const ORCHESTRATION = ['langchain', '@langchain/', 'ai', '@ai-sdk/', 'mastra', '@mastra/'];
const FORBIDDEN = ['electron', '@ant-design/x', '@ant-design/x-sdk', 'express', 'fastify'];
/**
 * 运行时依赖的点名清单。**加一个就要在这里写明为什么**——这条门禁存在的全部意义是
 * 让新长出来的依赖被人看见一次。
 *
 * `@streamdown/code` / `@streamdown/mermaid`：Streamdown 2.5 把代码高亮（Shiki）与
 * 图表渲染（Mermaid）拆成了插件包，主包只留插件接口。不装这两个的后果是**静默降级**：
 * 代码块照样渲染、只是一色的灰；`mermaid` 围栏照样显示、显示的是源码。
 */
const ALLOW = [
  '@streamdown/code',
  '@streamdown/mermaid',
  '@tiptap/core',
  '@tiptap/extension-placeholder',
  '@tiptap/pm',
  '@tiptap/react',
  '@tiptap/starter-kit',
  '@topos/core',
  'antd',
  'lucide-react',
  'react',
  'react-dom',
  'streamdown',
];

const runtime = [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}),
];

const banned =
  (list: readonly string[]) =>
  (name: string): boolean =>
    list.some((item) => (item.endsWith('/') ? name.startsWith(item) : name === item));

function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return filesUnder(full);
    }
    return /\.tsx?$/.test(entry) ? [full] : [];
  });
}

function mentions(text: string, moduleName: string): boolean {
  const quoted = `['"\`]${moduleName.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&')}(/[^'"\`]*)?['"\`]`;
  return new RegExp(quoted).test(text);
}

describe('依赖与层边界', () => {
  it('运行时依赖不含 Electron / antd-x / 编排框架', () => {
    expect(runtime.filter(banned([...ORCHESTRATION, ...FORBIDDEN]))).toEqual([]);
  });

  it('运行时依赖是点名白名单', () => {
    expect([...runtime].sort()).toEqual([...ALLOW].sort());
  });

  it('files 只含 dist', () => {
    expect([manifest.name, manifest.files]).toEqual(['@topos/app', ['dist']]);
  });

  it('源码不 import @topos/cli、@topos/host、@topos/core 的 Node 入口、node:fs', () => {
    const offenders = filesUnder(srcRoot)
      .map((file) => ({ path: path.relative(packageRoot, file), text: readFileSync(file, 'utf8') }))
      .flatMap((file) => {
        const hits = ['@topos/cli', '@topos/host', 'node:fs', '@tauri-apps/plugin-fs'].filter(
          (name) => mentions(file.text, name),
        );
        const coreNode =
          mentions(file.text, '@topos/core') && !mentions(file.text, '@topos/core/protocol');
        return hits.length === 0 && !coreNode
          ? []
          : [`${file.path}: ${[...hits, coreNode ? '@topos/core' : ''].join(' ')}`];
      });
    expect(offenders).toEqual([]);
  });

  it('版本常量与清单一致', async () => {
    const { APP_VERSION } = await import('@/version.js');
    const pkg = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(APP_VERSION).toBe(pkg.version);
  });
});
