import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SHEET = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/surface/standalone.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//gu, '');

function rules(className: string): readonly string[] {
  const found = [...SHEET.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
    .filter((match) => new RegExp(`\\.${className}(?![\\w-])`, 'u').test(match[1] ?? ''))
    .map((match) => match[2] ?? '');
  if (found.length === 0) {
    throw new Error(`没有找到 .${className} 规则`);
  }
  return found;
}

function inlinePaddings(block: string): readonly string[] {
  const found: string[] = [];
  for (const match of block.matchAll(/padding(-inline|-left|-right)?\s*:\s*([^;}]+)/gu)) {
    const property = match[1] ?? '';
    const parts = (match[2] ?? '').trim().split(/\s+(?![^(]*\))/u);
    if (property === '-left' || property === '-right') {
      found.push(parts[0] ?? '');
    } else if (property === '-inline') {
      found.push(parts[0] ?? '', parts[1] ?? parts[0] ?? '');
    } else if (parts.length === 1) {
      found.push(parts[0] ?? '', parts[0] ?? '');
    } else if (parts.length === 4) {
      found.push(parts[1] ?? '', parts[3] ?? '');
    } else {
      found.push(parts[1] ?? '', parts[1] ?? '');
    }
  }
  return found;
}

describe('技能 route surface 与宿主的页面接缝', () => {
  it('route 根在任意响应式档位都不重复提供左右页边距', () => {
    const nonzero = rules('skill-page')
      .flatMap((block) => inlinePaddings(block))
      .filter((value) => value !== '0');
    expect(nonzero).toEqual([]);
  });

  it('不使用系统媒体查询覆盖宿主选择的明暗档', () => {
    expect(SHEET).not.toContain('prefers-color-scheme');
  });
});
