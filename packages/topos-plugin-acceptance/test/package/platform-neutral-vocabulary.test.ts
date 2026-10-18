/**
 * **平台包不认识任何一个插件的名字。**
 *
 * 词表从全部随仓插件的 manifest 自动抽取（`capability.title`、各界面 / 工具 / 模型槽的标题、
 * `internalTerms`、`brandIcons.id`），另加登记的同义改写词；不手抄、不读迁移台账，新插件进仓的那一刻就被
 * 覆盖。扫描范围是平台十一个包的**全部文本**：src、test、注释、CSS、md、gallery、配置，含注释——
 * 「平台注释不点名插件」是用户裁定的口径，把插件名换个同义说法写进注释算同一种越界（第二轮审计 N1）。
 *
 * 命中之后三条出路，没有第四条：
 * 1. 改措辞（首选）：写机制，不写清单；夹具一律「示例插件甲 / 乙」。
 * 2. 通用词：这个词在平台里是日常词义，没装该插件它依然成立 → 登记进 `GENERIC_TERMS` 并写理由。
 * 3. 存量：暂时改不动 → 登记进 `neutral-vocabulary-debt.json` 并写理由；**只许缩短不许增长**。
 *
 * 两张表的每一条都必须**仍然命中**，不再命中就是失效项，要删——留着它，以后有人在同一路径写下同一个词
 * 会被静默放行。门禁红了不许放宽判据。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ALIAS_TERMS,
  derivedTerms,
  platformHits,
  termPattern,
} from './support/neutral-vocabulary.js';
import { GENERIC_TERMS } from './support/neutral-vocabulary-generic.js';

interface DebtEntry {
  readonly reason: string;
  readonly files: readonly string[];
}

const DEBT = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'support/neutral-vocabulary-debt.json'), 'utf8'),
) as Readonly<Record<string, DebtEntry>>;

const TERMS = derivedTerms();
const HITS = platformHits(TERMS.map((entry) => entry.term));

describe('平台包不含插件的显示名与领域词', () => {
  it('词表确实从 manifest 抽到了词，且覆盖新近的插件与品牌图标', () => {
    const terms = new Set(TERMS.map((entry) => entry.term));
    expect(terms.size).toBeGreaterThan(60);
    for (const term of ['子代理', '知识库', '网页访问', '文档渲染', 'codex']) {
      expect(terms.has(term), term).toBe(true);
    }
  });

  it('文件页的声明标题在词表里，且平台任何文本都不写它（标题只经清单注入）', () => {
    const terms = new Set(TERMS.map((entry) => entry.term));
    expect(terms.has('我的文件')).toBe(true);
    expect(HITS.get('我的文件') ?? []).toEqual([]);
  });

  it('命中的词要么是登记的通用词，要么是登记在案的存量文件', () => {
    const unregistered = [...HITS].flatMap(([term, files]) => {
      if (term in GENERIC_TERMS) {
        return [];
      }
      const known = new Set(DEBT[term]?.files ?? []);
      return files
        .filter((file) => !known.has(file))
        .map(
          (file) => `${file} -> ${term}（${TERMS.find((entry) => entry.term === term)?.source}）`,
        );
    });
    expect(unregistered).toEqual([]);
  });

  it('通用词登记每一条都来自 manifest 词表、仍在平台命中、且写了理由', () => {
    const derived = new Set(TERMS.map((entry) => entry.term));
    const stale = Object.entries(GENERIC_TERMS)
      .filter(([term, reason]) => !derived.has(term) || !HITS.has(term) || reason.length < 12)
      .map(([term]) => term);
    expect(stale).toEqual([]);
  });

  it('存量登记每一条都写了理由、词仍在 manifest 词表里、文件仍然命中', () => {
    const derived = new Set(TERMS.map((entry) => entry.term));
    const stale = Object.entries(DEBT).flatMap(([term, entry]) => {
      const hit = new Set(HITS.get(term) ?? []);
      const problems = entry.files
        .filter((file) => !hit.has(file))
        .map((file) => `${term}: ${file}`);
      const bad = !derived.has(term) || entry.reason.length < 20 ? [`${term}: 词表或理由无效`] : [];
      return [...problems, ...bad];
    });
    expect(stale).toEqual([]);
  });

  it('通用词与存量不重叠（一个词只有一种处置）', () => {
    expect(Object.keys(DEBT).filter((term) => term in GENERIC_TERMS)).toEqual([]);
  });

  it('同义改写词在词表里，且不会被通用词表吞掉', () => {
    for (const alias of ALIAS_TERMS) {
      expect(TERMS.some((entry) => entry.term === alias.term)).toBe(true);
      expect(alias.term in GENERIC_TERMS).toBe(false);
    }
  });

  it('匹配自检：ASCII 词按词边界忽略大小写，中文词按子串', () => {
    expect(termPattern('work').test('the work item')).toBe(true);
    expect(termPattern('work').test('workspace')).toBe(false);
    expect(termPattern('work').test('framework')).toBe(false);
    expect(termPattern('GitHub').test('see github readme')).toBe(true);
    expect(termPattern('子代理').test('派发子代理运行')).toBe(true);
    expect(termPattern('Agent 运行').test('Agent 运行时')).toBe(true);
  });
});
