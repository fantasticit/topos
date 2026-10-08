/**
 * 门禁：旧 `toposKernel` 轨在 App 这一侧**一个字都不剩**（tasks §10.2，design §23.6）。
 *
 * 旧管理面（批准 / 停用 / 删除）、同 realm 的插件前端加载器与它的资源协议都已删除；
 * 斜杠命令改读 `plugin.commands`。这里扫 `src/` 的全部文本（含注释）：注释里留着旧名字，
 * 下一个读代码的人会以为那条路还在。
 *
 * Tauri 壳里的 `topos-plugin` scheme 与 CSP 不在 App 的 `src/` 里，归 D1。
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
  /topos-plugin:\/\//u,
  /loadPluginSurfaces/u,
] as const;

function sourceFiles(root: string): readonly string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|css)$/u.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

it('App 源码不含旧内核插件轨的 RPC、组件名与资源协议', () => {
  const hits = sourceFiles(sourceRoot).flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return FORBIDDEN.filter((pattern) => pattern.test(source)).map(
      (pattern) => `${path.relative(sourceRoot, file)}: ${pattern.source}`,
    );
  });

  expect(hits).toEqual([]);
});
