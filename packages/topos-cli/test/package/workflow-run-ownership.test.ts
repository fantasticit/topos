import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '../..');

describe('Workflow 运行装配归插件 owner', () => {
  it('CLI 拼装层不再手工物化 source、配置、工具或提示词标志', () => {
    const wiring = readFileSync(
      path.join(packageRoot, 'src', 'commands', 'runtime-plugin-wiring.ts'),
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

  it('CLI 运行时清单不再携带 Workflow，包内测试只经 devDependency 使用 owner 契约', () => {
    const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
      readonly dependencies?: Readonly<Record<string, string>>;
      readonly devDependencies?: Readonly<Record<string, string>>;
    };

    expect(manifest.dependencies).not.toHaveProperty('@topos/plugin-workflow');
    expect(manifest.devDependencies?.['@topos/plugin-workflow']).toBe('workspace:*');
  });
});
