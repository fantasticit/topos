import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '../..');

function sourceTree(dir: string): string {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const found = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return [sourceTree(found)];
      }
      return entry.name.endsWith('.ts') ? [readFileSync(found, 'utf8')] : [];
    })
    .join('\n');
}

describe('上下文运行装配归插件 owner', () => {
  it('Host 不再静态物化 Context 配置、提示词标志或回读工具', () => {
    const text = sourceTree(path.join(packageRoot, 'src'));

    for (const forbidden of [
      "from '@topos/plugin-context'",
      'CONTEXT_CONFIG_KEY',
      'CONTEXT_PROMPT_FLAG',
      'blobReadToolExtension',
      'contextConfigOf',
      'ASSUMED_CONTEXT_WINDOW',
    ]) {
      expect(text).not.toContain(forbidden);
    }
    expect(() =>
      readFileSync(path.join(packageRoot, 'src', 'context-config.ts'), 'utf8'),
    ).toThrow();
  });
});
