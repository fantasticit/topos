import type { MemoryRecallReason } from './events.js';
import { tokenizeMemoryText } from './search.js';
import type { MemoryRecord } from './types.js';

const CJK_RUN_RE =
  /[\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}]+/gu;
const TEXT_RUN_RE = /[\p{Letter}\p{Number}\p{Mark}]+/gu;
const CJK_RE =
  /[\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}]/u;
const IDENTIFIER_CHAR_RE = /[\p{Letter}\p{Number}\p{Mark}_-]/u;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function hasBoundedId(query: string, rawId: string): boolean {
  const id = rawId;
  const characters = Array.from(id);
  if (characters.length === 0) {
    return false;
  }
  const leading = IDENTIFIER_CHAR_RE.test(characters[0] as string)
    ? '(?<![\\p{Letter}\\p{Number}\\p{Mark}_-])'
    : '';
  const trailing = IDENTIFIER_CHAR_RE.test(characters.at(-1) as string)
    ? '(?![\\p{Letter}\\p{Number}\\p{Mark}_-])'
    : '';
  return new RegExp(`${leading}${escapeRegExp(id)}${trailing}`, 'u').test(query);
}

function cjkPhraseFragments(text: string): readonly string[] {
  const fragments: string[] = [];
  for (const run of text.normalize('NFKC').toLowerCase().match(CJK_RUN_RE) ?? []) {
    const characters = Array.from(run);
    for (let index = 0; index + 4 <= characters.length; index += 1) {
      fragments.push(characters.slice(index, index + 4).join(''));
    }
  }
  return fragments;
}

function latinPhrasePairs(text: string): readonly string[] {
  const pairs: string[] = [];
  let previous: string | undefined;
  for (const run of text.normalize('NFKC').toLowerCase().match(TEXT_RUN_RE) ?? []) {
    if (CJK_RE.test(run)) {
      previous = undefined;
      continue;
    }
    if (previous !== undefined) {
      pairs.push(`${previous}\u0000${run}`);
    }
    previous = run;
  }
  return pairs;
}

function hasExactPhrase(record: MemoryRecord, query: string): boolean {
  const queryCjkFragments = new Set(cjkPhraseFragments(query));
  const cjk = cjkPhraseFragments(record.text).some((fragment) => queryCjkFragments.has(fragment));
  if (cjk) {
    return true;
  }
  const queryPairs = new Set(latinPhrasePairs(query));
  return latinPhrasePairs(record.text).some((pair) => queryPairs.has(pair));
}

function containsTermSequence(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) {
    return false;
  }
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    const matches = needle.every((term, offset) => haystack[start + offset] === term);
    if (matches) {
      return true;
    }
  }
  return false;
}

function hasExactTag(record: MemoryRecord, query: string): boolean {
  const queryTerms = tokenizeMemoryText(query);
  return record.tags.some((tag) => containsTermSequence(queryTerms, tokenizeMemoryText(tag)));
}

/** 生成候选的精确命中证据；与 BM25 证据保持独立。 */
export function exactReasonsFor(record: MemoryRecord, query: string): MemoryRecallReason[] {
  const reasons: MemoryRecallReason[] = [];
  if (hasBoundedId(query, record.id)) {
    reasons.push('id');
  }
  if (hasExactTag(record, query)) {
    reasons.push('tag');
  }
  if (hasExactPhrase(record, query)) {
    reasons.push('phrase');
  }
  return reasons;
}
