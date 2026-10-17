/**
 * **应用与界面库的源码不认识任何一家具体的连接器或外部 Agent 产品。**
 *
 * 品牌图标由插件在清单的 `declares.brandIcons` 里声明，平台按不透明种子通用渲染；没有声明就画通用
 * 占位。因此两处源码（去掉注释之后）既不得出现具体品牌词，也不得再有按品牌写的图标文件。
 *
 * 这是跨包的归属断言，所以住在验收层：平台自己的测试树里不得再出现品牌词（`platform-plugin-ownership`）。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const BRAND_WORDS = /feishu|飞书|codex|gemini|claude/iu;
const SURFACES = [
  { name: '应用源码', root: 'packages/topos-app/src', minimumFiles: 100 },
  { name: '界面库源码', root: 'packages/topos-ui/src', minimumFiles: 30 },
] as const;

function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

function withoutComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:])\/\/.*$/gmu, '$1');
}

describe.each(SURFACES)('$name不认识具体品牌', ({ root, minimumFiles }) => {
  const base = path.join(WORKSPACE_ROOT, root);
  const sources = filesUnder(base).filter((file) => /\.(?:tsx?|css)$/u.test(file));

  it('源码树非空（扫描没有扫空气）', () => {
    expect(sources.length).toBeGreaterThan(minimumFiles);
  });

  it('没有按品牌命名的图标文件', () => {
    const named = sources.filter((file) => BRAND_WORDS.test(path.basename(file)));

    expect(named.map((file) => path.relative(base, file))).toEqual([]);
  });

  it('去掉注释后的源码里没有品牌词', () => {
    const hits = sources.filter((file) =>
      BRAND_WORDS.test(withoutComments(readFileSync(file, 'utf8'))),
    );

    expect(hits.map((file) => path.relative(base, file))).toEqual([]);
  });
});
