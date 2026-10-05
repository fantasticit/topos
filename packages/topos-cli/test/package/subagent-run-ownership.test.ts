import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '../..');

describe('子代理运行装配归插件 owner', () => {
  it('CLI 拼装层不再手工物化配置、提示词变量或运行扩展', () => {
    const wiring = readFileSync(
      path.join(packageRoot, 'src', 'commands', 'runtime-plugin-wiring.ts'),
      'utf8',
    );
    const capabilities = readFileSync(
      path.join(packageRoot, 'src', 'commands', 'runtime-capabilities.ts'),
      'utf8',
    );

    for (const forbidden of [
      'SUBAGENT_CONFIG_KEY',
      'subagentAgentExtension',
      'subagentPromptFlags',
      'subagentPromptVars',
    ]) {
      expect(wiring).not.toContain(forbidden);
    }
    expect(capabilities).not.toContain('teamDerivesRuns');
    expect(capabilities).not.toContain('enabledCapabilityWithEnvironmentKey');
    expect(capabilities).toMatch(
      /pluginRunNeedsDelegatedWritableRoots\(\s*contributions,\s*enabledPluginIds,\s*\)/,
    );
    expect(capabilities).not.toMatch(
      /pluginRunNeedsDelegatedWritableRoots\(\s*options\.pluginContributions/u,
    );
  });
});
