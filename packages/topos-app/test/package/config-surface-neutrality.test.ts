/**
 * 配置二级页对平台是通用的：入口只由目录里的声明生成（topos-plugin-config-subpage 裁决 6）。
 * App 非测试源码里不得出现原先占 route 槽、现已迁入插件页二级页的四个界面的 id，也不得出现它们的包名。
 */
import path from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

function filesUnder(root: string): readonly string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

it('App 源码不含四个配置界面的 surface id 与对应插件包名', () => {
  const forbidden =
    /(['"`])(?:assistants|mcp|wiki|agent-runtimes)\1|@topos\/plugin-(?:assistant-channels|mcp|wiki|external-agent)/g;
  const files = filesUnder(source);
  expect(files.length).toBeGreaterThan(50);
  const leaks = files.flatMap((file) => {
    const matches = readFileSync(file, 'utf8').match(forbidden);
    return matches === null
      ? []
      : matches.map((match) => `${path.relative(source, file)}: ${match}`);
  });

  expect(leaks).toEqual([]);
});

it('扫描确实能抓到违规写法（防止正则失效后永远绿）', () => {
  const forbidden =
    /(['"`])(?:assistants|mcp|wiki|agent-runtimes)\1|@topos\/plugin-(?:assistant-channels|mcp|wiki|external-agent)/;
  expect(forbidden.test("route === 'wiki'")).toBe(true);
  expect(forbidden.test('import x from "@topos/plugin-mcp"')).toBe(true);
  expect(forbidden.test("const id = 'agent-runtimes'")).toBe(true);
  expect(forbidden.test('plugin-config:@fixture/owner')).toBe(false);
});
