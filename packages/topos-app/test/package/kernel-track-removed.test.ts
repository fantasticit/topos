/**
 * 门禁：旧 `toposKernel` 轨在 App 这一侧**一个字都不剩**（tasks §10.2，design §23.6）。
 *
 * 旧管理面（批准 / 停用 / 删除）、按插件标识分派的前端加载器与裸资源路径都已删除；
 * 斜杠命令改读 `plugin.commands`。这里扫 `src/` 的全部文本（含注释）：注释里留着旧名字，
 * 下一个读代码的人会以为那条路还在。
 *
 * 新 hardcut 边界仍用 Desktop 的 `topos-plugin` scheme 交付宿主签发的短期 ESM 会话资源，
 * 但 App 只能在通用 session URL 解析器中接触它，不能恢复旧的插件前端注册表。这条不是白名单
 * 放行：任何写法的 `topos-plugin` 协议（含 Windows 的 `http://topos-plugin.localhost`）都被扫出，
 * 只有解析器里那两个协议源逐字放行。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

const sourceRoot = path.resolve(import.meta.dirname, '../../src');

const FORBIDDEN = [
  /plugin\.kernel\./u,
  /KernelPlugin/u,
  /kernelPlugin/u,
  /plugin-asset/u,
  /loadPluginSurfaces/u,
] as const;

function sourceFiles(root: string): readonly string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|css)$/u.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

it('App 源码不含旧内核插件轨的 RPC、组件名与加载器', () => {
  const hits = sourceFiles(sourceRoot).flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return FORBIDDEN.filter((pattern) => pattern.test(source)).map(
      (pattern) => `${path.relative(sourceRoot, file)}: ${pattern.source}`,
    );
  });

  expect(hits).toEqual([]);
});

/**
 * `topos-plugin` 受控资源协议的**全部**写法：自定义 scheme（macOS / Linux 的
 * `topos-plugin://…`，以及任何 `topos-plugin:` 变体）与 Windows WebView2 把自定义 scheme
 * 映射成的 `http(s)://topos-plugin.localhost…`。按整段 URL 记下，好让合法用法逐字放行、
 * 其余任何写法（换主机、换路径、换协议头、大小写变体）都算残留。
 */
const PLUGIN_SCHEME = /(?:[a-z][a-z0-9+.-]*:\/\/)?topos-plugin(?::|\.localhost)[^\s'"`)]*/giu;

/** 唯一合法的出现：通用 session URL 解析器里那两个协议源，一个平台一个。 */
const ALLOWED_SCHEME_USES = [
  'app/routing/plugin-surface-session.ts: http://topos-plugin.localhost',
  'app/routing/plugin-surface-session.ts: topos-plugin://localhost',
] as const;

function pluginSchemeUsesIn(file: string, source: string): readonly string[] {
  return [...source.matchAll(PLUGIN_SCHEME)].map((match) => `${file}: ${match[0]}`);
}

it('受控资源协议的扫描器认得每一种写法', () => {
  const sample = [
    "const a = 'topos-plugin://localhost';",
    "const b = 'http://topos-plugin.localhost';",
    "const c = 'https://topos-plugin.localhost/plugin-surface/x.js';",
    "const d = 'topos-plugin://other-host/a.js';",
    "const e = 'TOPOS-PLUGIN://localhost';",
    "const f = 'topos-plugin:/odd';",
  ].join('\n');

  expect(pluginSchemeUsesIn('x.ts', sample)).toEqual([
    'x.ts: topos-plugin://localhost',
    'x.ts: http://topos-plugin.localhost',
    'x.ts: https://topos-plugin.localhost/plugin-surface/x.js',
    'x.ts: topos-plugin://other-host/a.js',
    'x.ts: TOPOS-PLUGIN://localhost',
    'x.ts: topos-plugin:/odd',
  ]);
});

it('受控资源协议只在通用 surface 会话 URL 解析器中出现，且只有两个平台的协议源', () => {
  const hits = sourceFiles(sourceRoot).flatMap((file) =>
    pluginSchemeUsesIn(path.relative(sourceRoot, file), readFileSync(file, 'utf8')),
  );

  expect([...hits].sort()).toEqual([...ALLOWED_SCHEME_USES].sort());
});
