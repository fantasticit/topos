import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '../..');

describe('Workflow 运行装配归插件 owner', () => {
  it('Host 拼装层不再手工物化 source、配置、工具或提示词标志', () => {
    const wiring = readFileSync(path.join(packageRoot, 'src', 'run-wiring.ts'), 'utf8');

    for (const forbidden of [
      'WORKFLOW_CONFIG_KEY',
      'WORKFLOW_PROMPT_FLAG',
      'workflowToolExtension',
      'createNodeWorkflowSource',
      "enabled.has('workflow')",
    ]) {
      expect(wiring).not.toContain(forbidden);
    }
  });
});
