/**
 * **平台不认识任何一家具体的连接器或外部 Agent 产品。**
 *
 * 品牌图标由插件在清单的 `declares.brandIcons` 里声明，平台按不透明种子通用渲染；没有声明就画通用
 * 占位。因此界面库源码（去掉注释之后）既不得出现具体品牌词，也不得再有按品牌写的图标文件或样式特判。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = path.resolve(import.meta.dirname, '../../src');
const BRAND_WORDS = /feishu|飞书|codex|gemini|claude/iu;

function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

function withoutComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:])\/\/.*$/gmu, '$1');
}

const SOURCES = filesUnder(SRC).filter((file) => /\.(?:tsx?|css)$/u.test(file));

describe('界面库源码不认识具体品牌', () => {
  it('源码树非空（扫描没有扫空气）', () => {
    expect(SOURCES.length).toBeGreaterThan(30);
  });

  it('没有按品牌命名的图标文件', () => {
    const named = SOURCES.filter((file) => BRAND_WORDS.test(path.basename(file)));

    expect(named.map((file) => path.relative(SRC, file))).toEqual([]);
  });

  it('去掉注释后的源码里没有品牌词', () => {
    const hits = SOURCES.filter((file) =>
      BRAND_WORDS.test(withoutComments(readFileSync(file, 'utf8'))),
    );

    expect(hits.map((file) => path.relative(SRC, file))).toEqual([]);
  });
});
