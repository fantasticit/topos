import type { UiContribution } from '@topos/ui-extension';
import { parseMentions, serializeMention } from './mention.js';
/** 历史兼容由引用的所有者提供；未知、冲突或失败都保留原始文本。 */
export function hydrateLegacyReference(
  text: string,
  sources: readonly UiContribution<'mention.source'>[],
): string {
  if (parseMentions(text).length > 0) {
    return text;
  }
  const candidates: string[] = [];
  for (const source of sources) {
    try {
      const parsed = source.parseLegacy?.(text);
      if (parsed === undefined) {
        continue;
      }
      if (
        typeof parsed.id !== 'string' ||
        parsed.id === '' ||
        typeof parsed.label !== 'string' ||
        typeof parsed.rest !== 'string'
      ) {
        return text;
      }
      const token = serializeMention({ kind: source.key, id: parsed.id, label: parsed.label });
      candidates.push(parsed.rest === '' ? token : `${token} ${parsed.rest}`);
    } catch {
      return text;
    }
  }
  return candidates.length === 1 ? candidates[0]! : text;
}
