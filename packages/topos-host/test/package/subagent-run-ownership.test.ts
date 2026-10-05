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

describe('子代理运行装配归插件 owner', () => {
  it('Host 不再手工物化配置、提示词变量或运行扩展', () => {
    const text = sourceTree(path.join(packageRoot, 'src'));

    for (const forbidden of [
      'SUBAGENT_CONFIG_KEY',
      'subagentAgentExtension',
      'subagentPromptFlags',
      'subagentPromptVars',
    ]) {
      expect(text).not.toContain(forbidden);
    }
    expect(text).not.toContain("enabled.has('subagent')");
    expect(text).not.toContain("summon.ref?.kind === 'team'");
    expect(text).toMatch(
      /pluginRunNeedsDelegatedWritableRoots\(\s*pluginGeneration\.registry,\s*enabledPluginIds,\s*\)/,
    );
    expect(text).not.toMatch(
      /pluginRunNeedsDelegatedWritableRoots\(\s*input\.host\.pluginContributions/u,
    );
    expect(() =>
      readFileSync(path.join(packageRoot, 'src', 'run-agent-extensions.ts'), 'utf8'),
    ).toThrow();
  });
});
