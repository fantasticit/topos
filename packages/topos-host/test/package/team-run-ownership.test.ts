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
      return /\.tsx?$/u.test(entry.name) ? [readFileSync(found, 'utf8')] : [];
    })
    .join('\n');
}

describe('Team 运行投影归插件 owner', () => {
  it('Host 源码不再静态装配 Team 工具、agent 或提示词投影', () => {
    const source = sourceTree(path.join(packageRoot, 'src'));

    for (const token of [
      'teamToolExtension',
      'teamAgentExtension',
      'teamPromptFlags',
      'teamPromptVarsOf',
      'teamPromptDir',
      'TEAM_PROMPT_FLAG',
      'TEAM_MEMBER_PROMPT_FLAG',
      'TEAM_ADMIN_PROMPT_FLAG',
      'runAgentExtensionsFor',
    ]) {
      expect(source).not.toContain(token);
    }
    expect(() =>
      readFileSync(path.join(packageRoot, 'src', 'run-agent-extensions.ts'), 'utf8'),
    ).toThrow();
  });
});
