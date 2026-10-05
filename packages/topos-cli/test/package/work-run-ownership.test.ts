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

describe('工作项运行就绪归通用插件附件协议', () => {
  it('CLI 不再调用 Work 专用入口，而是在 agent 起跑前等待通用 ready', () => {
    const body = readFileSync(
      path.join(packageRoot, 'src', 'commands', 'runtime-run-body.ts'),
      'utf8',
    );

    expect(body).not.toContain('readyWorkRuntime');
    expect(body).toMatch(
      /const agent = createAgent\(run, attachedConfig\);\s*await pluginRun\.ready\(agent, attachedConfig\);\s*outcome = await agent\.start/u,
    );
  });

  it('CLI 不再静态具体化 Work 基础配置、工具、扩展、提示词或环境开关', () => {
    const tree = sourceTree(path.join(packageRoot, 'src'));
    const sources = ['runtime-plugin-wiring.ts', 'runtime-capabilities.ts']
      .map((file) => readFileSync(path.join(packageRoot, 'src', 'commands', file), 'utf8'))
      .join('\n');
    for (const token of [
      'type WorkConfig',
      'workToolExtension',
      'workAgentExtension',
      'WORK_PROMPT_FLAG',
      'APPROVAL_PROMPT_FLAG',
      'ENV_KEYS.work',
    ]) {
      expect(sources).not.toContain(token);
    }
    expect(tree).not.toMatch(/\[WORK_CONFIG_KEY\]\s*:/u);
    expect(tree).not.toContain('workRunContribution');
    expect(tree).not.toContain('createJobManager');
    expect(tree.match(/extensions\[WORK_CONFIG_KEY\]\s*=/gu)).toHaveLength(1);
    expect(tree).toMatch(
      /extensions\[WORK_CONFIG_KEY\]\s*=\s*mergeWorkCoordinationContribution\(\s*pluginRun\.extensions\[WORK_CONFIG_KEY\]/u,
    );

    const external = readFileSync(
      path.join(packageRoot, 'src', 'commands', 'external-wiring.ts'),
      'utf8',
    );
    expect(external).not.toContain('WORK_CONFIG_KEY');
    expect(external).toContain('workConfigOf');
    expect(external).toContain('workStoreFor');
  });
});
