import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '../..');

describe('工作项运行就绪归通用插件附件协议', () => {
  it('Host 不再调用 Work 专用入口，而是在 agent 起跑前等待通用 ready', () => {
    const driver = readFileSync(path.join(packageRoot, 'src', 'run-driver.ts'), 'utf8');

    expect(driver).not.toContain('readyWorkRuntime');
    expect(driver).toMatch(
      /const agent = createAgent\(run, attachedConfig\);\s*await pluginRun\.ready\(agent, attachedConfig\);\s*startPreparedAgent/u,
    );
  });
});
