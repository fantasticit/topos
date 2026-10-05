import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '../..');

describe('上下文运行装配归插件 owner', () => {
  it('CLI 不再静态物化 Context 配置、提示词标志或回读工具', () => {
    const text = ['runtime-capabilities.ts', 'runtime-options.ts', 'runtime-plugin-wiring.ts']
      .map((file) => readFileSync(path.join(packageRoot, 'src', 'commands', file), 'utf8'))
      .join('\n');

    for (const forbidden of [
      "from '@topos/plugin-context'",
      'CONTEXT_CONFIG_KEY',
      'CONTEXT_PROMPT_FLAG',
      'blobReadToolExtension',
      'lifecycleId',
    ]) {
      expect(text).not.toContain(forbidden);
    }
  });
});
