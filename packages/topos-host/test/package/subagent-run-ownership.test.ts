import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '../..');

function source(name: string): string {
  return readFileSync(path.join(packageRoot, 'src', name), 'utf8');
}

describe('子代理运行装配归插件 owner', () => {
  it('Host 不再手工物化配置、提示词变量或运行扩展', () => {
    const text = [source('run-wiring.ts'), source('run-agent-extensions.ts')].join('\n');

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
      /pluginRunNeedsDelegatedWritableRoots\(\s*input\.host\.pluginContributions,\s*enabledPluginIds,\s*\)/,
    );
  });
});
