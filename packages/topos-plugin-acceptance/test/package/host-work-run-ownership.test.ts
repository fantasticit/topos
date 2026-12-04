import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/** 被守的是宿主包；这份用例住在验收包里，因为守卫词表本身就是插件知识。 */
const packageRoot = path.resolve(import.meta.dirname, '../../../topos-host');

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

describe('条目运行就绪归通用插件附件协议', () => {
  it('Host 不再调用 Work 专用入口，而是在 agent 起跑前等待通用 ready', () => {
    const driver = readFileSync(path.join(packageRoot, 'src', 'run-driver.ts'), 'utf8');

    expect(driver).not.toContain('readyWorkRuntime');
    expect(driver).not.toContain('ready(attachedConfig)');
    expect(driver).toMatch(
      /const agent = createAgent\(run, attachedConfig\);\s*await pluginRun\.ready\(agent, attachedConfig\);\s*pluginGeneration\.assertCurrent\(\);\s*await startPreparedAgent/u,
    );
  });

  it('Host 不再静态具体化 Work 基础配置、工具、扩展或提示词', () => {
    const tree = sourceTree(path.join(packageRoot, 'src'));
    const sources = [
      'run-wiring.ts',
      'run-wiring-types.ts',
      'run-wiring-summon.ts',
      'run-driver.ts',
    ]
      .map((file) => readFileSync(path.join(packageRoot, 'src', file), 'utf8'))
      .join('\n');
    for (const token of [
      'type WorkConfig',
      'workToolExtension',
      'workAgentExtension',
      'WORK_PROMPT_FLAG',
      'APPROVAL_PROMPT_FLAG',
      'readonly job:',
      'workStoreFor',
    ]) {
      expect(sources).not.toContain(token);
    }
    expect(tree).not.toMatch(/\[WORK_CONFIG_KEY\]\s*:/u);
    expect(tree).not.toContain('workRunContribution');
    expect(tree).not.toContain('createJobManager');
    expect(tree).not.toContain('WORK_CONFIG_KEY');
    expect(tree).not.toContain('mergeWorkCoordinationContribution');
    expect(() =>
      readFileSync(path.join(packageRoot, 'src', 'run-agent-extensions.ts'), 'utf8'),
    ).toThrow();
  });
});
