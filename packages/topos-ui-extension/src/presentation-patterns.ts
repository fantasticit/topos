import type { ToolPresentation, ToolPresentationPattern } from './presentation-types.js';

export function patternEntries(
  patterns: readonly ToolPresentationPattern[],
): Readonly<Record<string, ToolPresentationPattern>> {
  const entries: Array<readonly [string, ToolPresentationPattern]> = [];
  const seen = new Set<string>();
  for (const pattern of patterns) {
    if (
      pattern.prefix.trim() === '' ||
      pattern.separator === '' ||
      pattern.labelPrefix.trim() === ''
    ) {
      throw new Error('动态工具呈现模式必须声明非空的前缀、分隔符和显示名称。');
    }
    if (seen.has(pattern.prefix)) {
      throw new Error(`动态工具呈现前缀 ${pattern.prefix} 在同批清单中重复。`);
    }
    seen.add(pattern.prefix);
    entries.push([pattern.prefix, pattern]);
  }
  return Object.fromEntries(entries);
}

export function patternedTool(
  name: string,
  patterns: ReadonlyMap<string, ToolPresentationPattern & { readonly owner: string }>,
): (ToolPresentation & { readonly owner: string }) | undefined {
  const pattern = [...patterns.values()]
    .filter((one) => name.startsWith(one.prefix))
    .sort((left, right) => right.prefix.length - left.prefix.length)[0];
  if (pattern === undefined) {
    return undefined;
  }
  const boundary = name.indexOf(pattern.separator, pattern.prefix.length);
  const end = boundary + pattern.separator.length;
  if (boundary <= pattern.prefix.length || end >= name.length) {
    return undefined;
  }
  return {
    label: `${pattern.labelPrefix} · ${name.slice(pattern.prefix.length, boundary)} · ${name.slice(end)}`,
    owner: pattern.owner,
    tone: pattern.tone,
    icon: pattern.icon,
    output: pattern.output,
    ...(pattern.summary === undefined ? {} : { summary: pattern.summary }),
  };
}
