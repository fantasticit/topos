/**
 * **平台不含插件词，插件的词住在 manifest 里。**
 *
 * 这是唯一合法的跨包观察点：vitest 按包跑，任何一个平台包的用例都不能读别人的 manifest。
 * 判据：随仓插件在 `declares.internalTerms` / `declares.storage[].purpose` 里声明过的词，
 * 一个都不许出现在平台资产的原文里（核心与宿主的提示词 md、开发期内部词表、`runtime-access.ts`
 * 的静态理由）。原文是未做变量展开的那份——展开发生在装配期，由声明汇总填入。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertDataDirName } from '@topos/core';
import { STORAGE_DATA_DIR_GRAMMAR, parseToposPluginManifest } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { INTERNAL_JARGON_WORDS, scanJargon } =
  require('eslint-plugin-topos/internal-jargon-patterns.cjs') as {
    readonly INTERNAL_JARGON_WORDS: readonly string[];
    readonly scanJargon: (text: string) => readonly { index: number; word: string }[];
  };

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const packagesDir = path.join(repoRoot, 'packages');

interface Declarer {
  readonly id: string;
  readonly terms: readonly string[];
  readonly purposes: readonly string[];
}

function bundledManifests(): readonly ReturnType<typeof parseToposPluginManifest>[] {
  return readdirSync(packagesDir)
    .map((name) => path.join(packagesDir, name, 'package.json'))
    .filter((file) => {
      try {
        return 'toposPlugin' in (JSON.parse(readFileSync(file, 'utf8')) as object);
      } catch {
        return false;
      }
    })
    .map((file) => parseToposPluginManifest(readFileSync(file, 'utf8')));
}

const declarers: readonly Declarer[] = bundledManifests().map((manifest) => ({
  id: manifest.id,
  terms: manifest.declares.internalTerms ?? [],
  purposes: (manifest.declares.storage ?? []).map(({ purpose }) => purpose),
}));
const declared = [...new Set(declarers.flatMap((one) => [...one.terms, ...one.purposes]))];

/** ASCII 词按词边界匹配，免得 `work` 命中 `workspace`；其余按子串。 */
function mentions(text: string, word: string): boolean {
  if (/^[\x21-\x7e ]+$/u.test(word)) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    return new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`, 'iu').test(text);
  }
  return text.includes(word);
}

function markdownIn(dir: string): readonly { readonly file: string; readonly text: string }[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .map((name) => ({
      file: path.join(dir, name),
      text: readFileSync(path.join(dir, name), 'utf8'),
    }));
}

/** 只取字符串字面量：注释里讲设计的话不是模型读到的东西。 */
function stringLiteralsOf(source: string): string {
  return (source.match(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/gu) ?? []).join('\n');
}

describe('声明集合', () => {
  it('不为空：声明全被删掉时，下面的跳闸不能空转', () => {
    expect(declared.length).toBeGreaterThan(0);
    expect(declarers.some((one) => one.terms.length > 0)).toBe(true);
    expect(declarers.some((one) => one.purposes.length > 0)).toBe(true);
  });

  it('随仓声明全部通过解析（合法、协议够新），用途名词不含内部词', () => {
    for (const one of declarers) {
      for (const purpose of one.purposes) {
        expect(scanJargon(purpose), `${one.id} 的用途「${purpose}」`).toEqual([]);
      }
    }
  });

  it('开发期内部词表只放平台词：与任何插件声明不相交', () => {
    const overlap = INTERNAL_JARGON_WORDS.filter((word) => declared.includes(word));
    expect(overlap).toEqual([]);
  });
});

describe('平台资产里没有插件声明过的词', () => {
  const assets = [
    ...markdownIn(path.join(packagesDir, 'topos-core/prompts')),
    ...markdownIn(path.join(packagesDir, 'topos-host/prompts')),
  ];

  it('核心与宿主的提示词原文', () => {
    expect(assets.length).toBeGreaterThan(0);
    const hits = assets.flatMap(({ file, text }) =>
      declared
        .filter((word) => mentions(text, word))
        .map((word) => `${path.basename(file)}:${word}`),
    );
    expect(hits).toEqual([]);
  });

  it('开发期内部词表本体', () => {
    const hits = declared.filter((word) =>
      INTERNAL_JARGON_WORDS.some((one) => mentions(one, word)),
    );
    expect(hits).toEqual([]);
  });

  it('runtime-access 的静态理由', () => {
    const source = readFileSync(
      path.join(packagesDir, 'topos-core/src/scope/runtime-access.ts'),
      'utf8',
    );
    const literals = stringLiteralsOf(source);
    expect(literals.length).toBeGreaterThan(0);
    expect(declared.filter((word) => mentions(literals, word))).toEqual([]);
  });
});

describe('dataDir 形状与核心同一条', () => {
  const samples = [
    'library',
    'a',
    '0',
    'a-b',
    'a--b',
    '-a',
    'a-',
    'A',
    'a_b',
    'a.b',
    'a/b',
    '',
    'x'.repeat(64),
    'x'.repeat(65),
  ];

  it.each(samples)('样本 %j 两边判定一致', (sample) => {
    const core = (() => {
      try {
        assertDataDirName(sample);
        return true;
      } catch {
        return false;
      }
    })();
    expect(STORAGE_DATA_DIR_GRAMMAR.test(sample)).toBe(core);
  });
});
