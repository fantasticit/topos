import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

interface Edge {
  readonly specifier: string;
  readonly typeOnly: boolean;
}

function edgesOf(source: string): readonly Edge[] {
  const pattern = /(?:^|\n)\s*(?:import|export)(\s+type)?\s[^;]*?from\s+'([^']+)'/gu;
  return [...source.matchAll(pattern)].flatMap((match) =>
    match[2] === undefined ? [] : [{ specifier: match[2], typeOnly: match[1] !== undefined }],
  );
}

function resolve(fromFile: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) {
    return undefined;
  }
  const guess = path.resolve(path.dirname(fromFile), specifier.replace(/\.js$/u, ''));
  for (const candidate of [`${guess}.ts`, `${guess}.tsx`, path.join(guess, 'index.ts')]) {
    try {
      readFileSync(candidate, 'utf8');
      return candidate;
    } catch {
      // 继续尝试下一种源码后缀。
    }
  }
  return undefined;
}

function violations(): readonly string[] {
  const queue = ['entry.tsx', 'standalone.tsx', 'overlay-standalone.tsx'].map((file) =>
    path.join(SRC, 'surface', file),
  );
  const seen = new Set(queue);
  const bad: string[] = [];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    for (const edge of edgesOf(readFileSync(file, 'utf8'))) {
      if (edge.typeOnly) {
        continue;
      }
      if (
        edge.specifier.startsWith('node:') ||
        /^@topos\/(?:app|host|core)(?:\/|$)/u.test(edge.specifier)
      ) {
        bad.push(`${path.relative(SRC, file)} → ${edge.specifier}`);
        continue;
      }
      const next = resolve(file, edge.specifier);
      if (next !== undefined && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return bad;
}

describe('消息通道界面浏览器边界', () => {
  it('完整 surface 引用闭包不进入 Node、App、Host 或 Core', () => {
    expect(violations()).toEqual([]);
  });
});
