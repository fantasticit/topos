/**
 * 平台中性词门禁的词表与扫描：词从全部插件 manifest 里**自动抽**，不手抄。
 *
 * 为什么不手抄：手抄的清单漏掉下一个新插件时不会报错（这个仓里出过不止一次）。manifest 是插件
 * 自己对外承认的名字，平台包里出现这些名字，就是平台认识了这个插件。
 */
import path from 'node:path';

import {
  PACKAGES_ROOT,
  PLATFORM_PACKAGES,
  pluginPackages,
  relativeToRoot,
  textFilesUnder,
  textOf,
  type PluginPackage,
} from './workspace.js';

export interface DerivedTerm {
  readonly term: string;
  /** 来自哪个插件的哪个字段，报错时给人看。 */
  readonly source: string;
}

/**
 * 同义改写词：平台注释曾经把「记忆、交付物」换成这些词，指的仍是同一批插件概念
 * （第二轮审计 N1）。manifest 抽不出来，所以显式登记；只许增不许删。
 */
export const ALIAS_TERMS: readonly DerivedTerm[] = [
  { term: '持久背景', source: '别名：记忆' },
  { term: '交付面', source: '别名：产物' },
];

const MIN_TERM_LENGTH = 2;

function fieldTerms(plugin: PluginPackage): readonly DerivedTerm[] {
  const { manifest } = plugin;
  const own = (term: unknown, field: string): readonly DerivedTerm[] =>
    typeof term === 'string' && term.trim().length >= MIN_TERM_LENGTH
      ? [{ term: term.trim(), source: `${plugin.name} ${field}` }]
      : [];
  return [
    ...own(manifest.capability.title, 'capability.title'),
    ...manifest.capability.modelSlots.flatMap((slot) =>
      own((slot as { title?: unknown }).title, 'modelSlots.title'),
    ),
    ...(manifest.declares.surfaces ?? []).flatMap((surface) =>
      own((surface as { title?: unknown }).title, 'surfaces.title'),
    ),
    ...(manifest.declares.tools ?? []).flatMap((tool) =>
      own((tool as { title?: unknown }).title, 'tools.title'),
    ),
    ...(manifest.declares.internalTerms ?? []).flatMap((term) => own(term, 'internalTerms')),
    ...(manifest.declares.brandIcons ?? []).flatMap((icon) =>
      own((icon as { id?: unknown }).id, 'brandIcons.id'),
    ),
  ];
}

/** 全部插件 manifest 抽出的词，按词去重（保留第一个来源）。 */
export function derivedTerms(): readonly DerivedTerm[] {
  const seen = new Map<string, DerivedTerm>();
  for (const entry of [...pluginPackages().flatMap(fieldTerms), ...ALIAS_TERMS]) {
    if (!seen.has(entry.term)) {
      seen.set(entry.term, entry);
    }
  }
  return [...seen.values()];
}

function escaped(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** ASCII 词按词边界、忽略大小写；中文词按子串。 */
export function termPattern(term: string): RegExp {
  return /^[\x21-\x7e ]+$/u.test(term)
    ? new RegExp(`(?<![A-Za-z0-9_@-])${escaped(term)}(?![A-Za-z0-9_-])`, 'iu')
    : new RegExp(escaped(term), 'u');
}

/** `term -> 命中它的平台文件（相对仓根）`。 */
export function platformHits(terms: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const patterns = terms.map((term) => [term, termPattern(term)] as const);
  const hits = new Map<string, string[]>();
  for (const packageName of PLATFORM_PACKAGES) {
    for (const file of textFilesUnder(path.join(PACKAGES_ROOT, packageName))) {
      const text = textOf(file);
      if (text === undefined) {
        continue;
      }
      for (const [term, pattern] of patterns) {
        if (pattern.test(text)) {
          hits.set(term, [...(hits.get(term) ?? []), relativeToRoot(file)]);
        }
      }
    }
  }
  return hits;
}
