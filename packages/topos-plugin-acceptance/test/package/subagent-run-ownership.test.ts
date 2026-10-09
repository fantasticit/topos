import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const HOST_ROOT = path.join(WORKSPACE_ROOT, 'packages', 'topos-host');
const CLI_ROOT = path.join(WORKSPACE_ROOT, 'packages', 'topos-cli');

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

/**
 * 子代理的运行装配归它自己（manifest `runs` 贡献原子物化配置、提示词变量与运行扩展）。两个组合根
 * 都不许手工物化——这条门禁点名子代理的标识，所以住在验收包里，不在平台包里（硬切 C5）。
 */
describe('子代理运行装配归插件 owner', () => {
  it('Host 不再手工物化配置、提示词变量或运行扩展', () => {
    const text = sourceTree(path.join(HOST_ROOT, 'src'));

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
      /materializePluginRunPlatformNeeds\(\s*pluginGeneration\.registry,\s*enabledPluginIds,\s*\)/,
    );
    expect(text).not.toMatch(
      /materializePluginRunPlatformNeeds\(\s*input\.host\.pluginContributions/u,
    );
    expect(() =>
      readFileSync(path.join(HOST_ROOT, 'src', 'run-agent-extensions.ts'), 'utf8'),
    ).toThrow();
  });

  it('CLI 拼装层不再手工物化配置、提示词变量或运行扩展', () => {
    const wiring = readFileSync(
      path.join(CLI_ROOT, 'src', 'commands', 'runtime-plugin-wiring.ts'),
      'utf8',
    );
    const capabilities = readFileSync(
      path.join(CLI_ROOT, 'src', 'commands', 'runtime-capabilities.ts'),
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
      /materializePluginRunPlatformNeeds\(\s*contributions,\s*enabledPluginIds\s*,?\s*\)/,
    );
    expect(capabilities).not.toMatch(
      /materializePluginRunPlatformNeeds\(\s*options\.pluginContributions/u,
    );
  });
});
