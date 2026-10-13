/**
 * 门禁：旧 `toposKernel` 轨在 App 这一侧**一个字都不剩**（tasks §10.2，design §23.6）。
 *
 * 旧管理面（批准 / 停用 / 删除）、按插件标识分派的前端加载器与裸资源路径都已删除；
 * 斜杠命令改读 `plugin.commands`。这里扫 `src/` 的全部文本（含注释）：注释里留着旧名字，
 * 下一个读代码的人会以为那条路还在。
 *
 * 新 hardcut 边界仍用 Desktop 的 `topos-plugin` scheme 交付宿主签发的短期 ESM 会话资源，
 * 但 App 只能在通用 session URL 解析器中接触它，不能恢复旧的插件前端注册表。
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

it('受控资源协议只在通用 surface 会话 URL 解析器中出现', () => {
  const hits = sourceFiles(sourceRoot)
    .filter((file) => /topos-plugin:\/\/localhost/u.test(readFileSync(file, 'utf8')))
    .map((file) => path.relative(sourceRoot, file));

  expect(hits).toEqual(['app/routing/plugin-surface-session.ts']);
});
