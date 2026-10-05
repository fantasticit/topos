import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const workspaceRoot = path.resolve(process.cwd(), '../..');
const cliRoot = path.join(workspaceRoot, 'packages', 'topos-cli');
const workflowPackage = '@topos/plugin-workflow';
const workflowDirectory = 'topos-plugin-workflow';

describe('Workflow 运行装配归插件 owner', () => {
  it('CLI 拼装层不再手工物化 source、配置、工具或提示词标志', () => {
    const wiring = readFileSync(
      path.join(cliRoot, 'src', 'commands', 'runtime-plugin-wiring.ts'),
      'utf8',
    );

    for (const forbidden of [
      'WORKFLOW_CONFIG_KEY',
      'WORKFLOW_PROMPT_FLAG',
      'workflowToolExtension',
      'createNodeWorkflowSource',
      'workflowExtensionConfig',
    ]) {
      expect(wiring).not.toContain(forbidden);
    }
  });

  it('CLI 运行时与测试清单都不再携带 Workflow owner 包', () => {
    const manifest = JSON.parse(readFileSync(path.join(cliRoot, 'package.json'), 'utf8')) as {
      readonly dependencies?: Readonly<Record<string, string>>;
      readonly devDependencies?: Readonly<Record<string, string>>;
    };

    expect(manifest.dependencies).not.toHaveProperty(workflowPackage);
    expect(manifest.devDependencies).not.toHaveProperty(workflowPackage);
  });

  it('CLI 测试配置不再为 Workflow owner 保留专用 alias', () => {
    const vitest = readFileSync(path.join(cliRoot, 'vitest.config.ts'), 'utf8');

    expect(vitest).not.toContain(`'${workflowPackage}'`);
    expect(vitest).not.toContain(`'${workflowPackage}/node'`);
    expect(vitest).not.toContain(workflowDirectory);
  });
});
