import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const HOST_SOURCE_ROOT = path.join(ROOT, 'packages/topos-host/src');

async function sourceFiles(directory: string): Promise<readonly string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const target = path.join(directory, entry.name);
      return entry.isDirectory() ? sourceFiles(target) : Promise.resolve([target]);
    }),
  );
  return files.flat();
}

async function matchesOf(pattern: RegExp): Promise<readonly string[]> {
  const files = (await sourceFiles(HOST_SOURCE_ROOT)).filter((file) => file.endsWith('.ts'));
  const matches = await Promise.all(
    files.map(async (file) => {
      const source = await readFile(file, 'utf8');
      return pattern.test(source) ? path.relative(HOST_SOURCE_ROOT, file) : undefined;
    }),
  );
  return matches.filter((file): file is string => file !== undefined).sort();
}

describe('External Agent 提示词标志所有权', () => {
  it('Host 源码树不再保存 owner 私有提示词标志', async () => {
    expect(await matchesOf(/\bexternalAgent\b/u)).toEqual([]);
  });

  it('Host 不再保留 owner 私有提示词标志的静态管道', async () => {
    expect(await matchesOf(/\bHOST_RESERVED_PROMPT_FLAGS\b/u)).toEqual([]);
  });

  it('Host 不得改用 owner flag 字面量或提示词目录 API 回填同一所有权', async () => {
    const forbidden = [
      /plugin\.topos_plugin_external_agent/u,
      /\bexternalPromptDir\b/u,
      /\bEXTERNAL_PROMPTS_DIR\b/u,
      /75-external-agent\.md/u,
      /plugin-external-agent[/\\]prompts/u,
    ];

    for (const pattern of forbidden) {
      expect(await matchesOf(pattern)).toEqual([]);
    }
  });
});
